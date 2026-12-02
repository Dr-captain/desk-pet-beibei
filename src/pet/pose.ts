import { bell, clamp, distance, lerp, smoothstep, softLimit } from "../core/mathx";
import { expAlpha, expApproach } from "../core/smoothing";
import { SPRING_CRISP, SPRING_SOFT, integrateSpring } from "../core/spring";
import { logVisual } from "../render/diagnostics";
import { CAT, MOUSE_CENTER, rigForBreed } from "../scene/layout";
import { isKeyboardCode, pawTargetFor } from "../scene/keymap";
import type { Settings } from "../settings/types";
import { isOnPet } from "./hit";
import {
  bubbleLifetime,
  createPose,
  isWheelCode,
  KEY_FLASH_MS,
  type InputFrame,
  type Pose,
  type Pulse,
  type WheelCode,
} from "./types";

/** 单帧 dt 上限。从长时间挂起恢复时，没有它就会瞬移。 */
const DT_LIMIT = 0.15;

const SLEEP_AFTER_MS = 60_000;
const BUBBLE_LIMIT = 7;
const GRIP_HOLD_MS = 450;
const WHEEL_HIGHLIGHT_MS = 160;
const MOUSE_WOBBLE_X = 9;
const MOUSE_WOBBLE_Y = 16;
const KEY_LIFT_PX = 16;
const KEY_LIFT_MS = 55;
const TYPING_HOLD_MS = 420;
// 桌面版空闲时要等两次 125ms 轮询才可能看到一次输入。
const MAX_INPUT_DELAY_MS = 300;
const INPUT_DELAY_LOG_INTERVAL_MS = 5_000;
const CAPS_GLANCE_MS = 400;
const CAPS_SETTLE_MS = 300;
const BLINK_CLOSE = 0.09;
const BLINK_HOLD = 0.04;
const BLINK_OPEN = 0.16;
const BLINK_OPEN_AT = BLINK_CLOSE + BLINK_HOLD;
const BLINK_PERIOD = BLINK_OPEN_AT + BLINK_OPEN;
const BLINK_GAPS = [4.1, 5.7, 3.3];
const EAR_FLICK_DELAY = 2.7;
const EAR_FLICK_GAPS = [6.2, 8.6, 7.4];
const EAR_FLICK_DURATION = 0.24;

type EarSide = "left" | "right";
type GripSource = "pointer" | "button" | "wheel";

interface KeyPress {
  id: number;
  at: number;
}

interface TimedTarget extends KeyPress {
  p: { x: number; y: number };
  held: boolean;
}

interface MotionSpan {
  id: number;
  startedAt: number;
}

interface WheelFeedback extends MotionSpan {
  code: WheelCode;
  lastAt: number;
  reversals: number;
}

export class PoseEngine {
  readonly pose: Pose;

  private settings: Settings;
  private frame: InputFrame | null = null;

  private seenPulse = 0;
  private latestPress = new Map<string, KeyPress>();
  private lastActionAt = 0;
  private nextInputDelayLogAt = 0;
  private nextWheelDelayLogAt = 0;
  private nextMotionId = 0;
  private sleepMotion: MotionSpan | null = null;
  private greeting: MotionSpan | null = null;

  private nextBlinkAt = BLINK_GAPS[0];
  private blinkIndex = 1;
  private blink: (MotionSpan & { startClosed: number }) | null = null;

  private breathPhase = 0;
  private tailPhase = 0;
  private readonly earRest = { left: 0, right: 0 };
  private nextEarFlickAt = EAR_FLICK_DELAY;
  private earFlickId = 0;
  private earFlick: { side: EarSide; startedAt: number } | null = null;

  private mouseWobble = { x: 0, y: 0 };
  private gripUntil = 0;
  private gripSource: GripSource = "pointer";
  private mouseReachMotion: MotionSpan | null = null;
  private wheelFeedback: WheelFeedback | null = null;

  private readyUntil = 0;
  private keyDirection = 0;
  private trackingGazeX = 0;
  private typingMotion: MotionSpan | null = null;
  private lookUpUntil = 0;
  private capsGlance: MotionSpan | null = null;
  private capsOn = false;

  private previousCursor: { x: number; y: number } | null = null;
  private mouseSample: { x: number; y: number } | null = null;

  /** 双爪是否已经停在目标上（用于判断能不能进入空闲节流） */
  private pawsSettled = false;

  constructor(settings: Settings) {
    this.settings = settings;
    this.pose = createPose(this.rig);
    logVisual("motion-ready", {
      breed: settings.breed,
      reducedMotion: settings.reducedMotion,
      keyFlashMs: KEY_FLASH_MS,
      gripHoldMs: GRIP_HOLD_MS,
      sleepTimeoutMs: SLEEP_AFTER_MS,
    });
  }

  setSettings(settings: Settings): void {
    const previous = this.settings;
    this.settings = settings;
    if (this.wheelFeedback && previous.showKeyBubbles !== settings.showKeyBubbles) {
      logVisual("wheel-toast-setting", {
        motionId: this.wheelFeedback.id,
        visible: settings.showKeyBubbles,
        source: "settings",
      });
    }
    if (previous.breed === settings.breed) return;

    const rigChanged = rigForBreed(previous.breed) !== this.rig;
    logVisual("character-selected", {
      previousBreed: previous.breed,
      breed: settings.breed,
      source: "settings",
      rigChanged,
    });
    if (!rigChanged) return;

    const rig = this.rig;
    Object.assign(this.pose.left, rig.restLeft, { vx: 0, vy: 0 });
    Object.assign(this.pose.right, rig.restRight, { vx: 0, vy: 0 });
    this.finishEarFlick("character-changed");
    this.nextEarFlickAt = this.pose.time + EAR_FLICK_DELAY;
    this.earRest.left = this.earRest.right = 0;
    this.pose.earLeft = this.pose.earRight = 0;
    this.pose.tail = this.pose.tailTip = 0;
    this.pose.petting = 0;
    this.finishGreeting("character-changed");
  }

  private get rig() {
    return rigForBreed(this.settings.breed);
  }

  // ---------------------------------------------------------------- 输入

  receive(frame: InputFrame, now: number): void {
    const wasSystemProtected = this.frame?.systemPrivacy === true;
    this.frame = frame;
    if (frame.systemPrivacy) {
      // 即使收到了排队的旧快照，也不能显示或重播保护期间的按键。
      for (const pulse of frame.pulses) this.seenPulse = Math.max(this.seenPulse, pulse.id);
      return;
    }
    if (wasSystemProtected) {
      this.capsOn = frame.capsLock;
      this.lastActionAt = now;
    }

    const pose = this.pose;
    const trackingBlocked =
      frame.privacy || this.settings.privacyMode || frame.paused || this.settings.paused;

    if (frame.capsLock !== this.capsOn) {
      if (!trackingBlocked) {
        this.lastActionAt = now;
        if (!this.settings.reducedMotion) {
          this.finishCapsGlance(now, "interrupted");
          this.lookUpUntil = now + CAPS_GLANCE_MS;
          this.capsGlance = { id: ++this.nextMotionId, startedAt: now };
          logVisual("caps-glance-started", {
            motionId: this.capsGlance.id,
            breed: this.settings.breed,
            source: "indicator",
          });
        }
      }
      this.capsOn = frame.capsLock;
    }

    // 就地更新，避免每帧新建两个 Set
    pose.pressed.clear();
    for (const code of frame.keys) pose.pressed.add(code);
    pose.buttons.clear();
    for (const code of frame.buttons) pose.buttons.add(code);

    let maxInputDelay = 0;
    for (const pulse of frame.pulses) {
      if (pulse.id <= this.seenPulse) continue;
      this.seenPulse = pulse.id;
      const age = now - pulse.atMs;
      const present = age <= MAX_INPUT_DELAY_MS;
      if (isWheelCode(pulse.code)) {
        if (!trackingBlocked && present) {
          this.lastActionAt = now;
          this.noteWheel(pulse.code, now);
          this.showMouseToast(pulse, now);
        } else if (!trackingBlocked && now >= this.nextWheelDelayLogAt) {
          logVisual("wheel-feedback-skipped", {
            source: "input-snapshot", result: "expired", elapsedMs: Math.round(age),
          });
          this.nextWheelDelayLogAt = now + INPUT_DELAY_LOG_INTERVAL_MS;
        }
        continue;
      }
      this.lastActionAt = now;

      // 以画面收到输入的那一帧起算，空闲时也能看见已经松开的短按。
      const at = present ? now : pulse.atMs;
      if (isKeyboardCode(pulse.code)) {
        this.latestPress.set(pulse.code, { id: pulse.id, at });
        if (present) pose.flashes.set(pulse.code, at);
        maxInputDelay = Math.max(maxInputDelay, age);
      } else if (pulse.code.startsWith("Mouse")) {
        if (!trackingBlocked && present) {
          this.holdMouse(now, "button");
          this.showMouseToast(pulse, now);
        }
        continue;
      }

      if (!this.settings.showKeyBubbles) continue;
      if (now - pulse.atMs >= 1000) continue;
      this.pushBubble(pulse);
    }

    if (!trackingBlocked && now >= this.nextInputDelayLogAt && maxInputDelay >= KEY_FLASH_MS) {
      logVisual("key-motion-delayed", {
        source: "input-snapshot",
        elapsedMs: Math.round(maxInputDelay),
        result: maxInputDelay <= MAX_INPUT_DELAY_MS ? "shown" : "expired",
      });
      this.nextInputDelayLogAt = now + INPUT_DELAY_LOG_INTERVAL_MS;
    }

    if (frame.keys.length > 0 || frame.buttons.length > 0) this.lastActionAt = now;
  }

  private pushBubble(pulse: Pulse): void {
    const pose = this.pose;
    const anchor = pawTargetFor(pulse.code, this.settings.layout) ?? {
      x: CAT.centerX,
      y: CAT.restRight.y,
    };

    pose.bubbles.push({
      id: pulse.id,
      code: pulse.code,
      atMs: pulse.atMs,
      x: anchor.x,
      y: anchor.y - 35,
    });

    if (pose.bubbles.length > BUBBLE_LIMIT) {
      pose.bubbles = pose.bubbles.slice(-BUBBLE_LIMIT);
    }
  }

  private showMouseToast(pulse: Pulse, now: number): void {
    if (!this.settings.showKeyBubbles) return;
    const current = this.pose.mouseToast;
    if (current && now - current.atMs < bubbleLifetime(current.code)) {
      current.code = pulse.code;
      current.atMs = now;
      return;
    }
    this.finishMouseToast(now, "expired");
    const id = ++this.nextMotionId;
    this.pose.mouseToast = { id, code: pulse.code, atMs: now };
    logVisual("mouse-toast-shown", { motionId: id, source: "mouse-input" });
  }

  private finishMouseToast(now: number, result: "expired" | "privacy" | "paused" | "setting-disabled"): void {
    const toast = this.pose.mouseToast;
    if (!toast) return;
    this.pose.mouseToast = undefined;
    logVisual("mouse-toast-hidden", {
      motionId: toast.id,
      result,
      sinceInputMs: Math.round(now - toast.atMs),
    });
  }

  private noteWheel(code: WheelCode, now: number): void {
    this.holdMouse(now, "wheel");
    const previous = this.wheelFeedback;
    if (previous && now - previous.lastAt < bubbleLifetime(previous.code)) {
      if (previous.code !== code) previous.reversals += 1;
      previous.code = code;
      previous.lastAt = now;
      return;
    }

    this.finishWheel(now, "completed");
    this.wheelFeedback = { id: ++this.nextMotionId, startedAt: now, lastAt: now, code, reversals: 0 };
    logVisual("wheel-feedback-started", {
      motionId: this.wheelFeedback.id,
      source: "input-snapshot",
      showToast: this.settings.showKeyBubbles,
    });
  }

  private finishWheel(now: number, result: "completed" | "privacy" | "paused"): void {
    const feedback = this.wheelFeedback;
    if (!feedback) return;
    this.wheelFeedback = null;
    this.pose.wheel = 0;
    logVisual("wheel-feedback-ended", {
      motionId: feedback.id,
      result,
      reversals: feedback.reversals,
      elapsedMs: Math.round(now - feedback.startedAt),
    });
  }

  private updateMouseFeedback(now: number): void {
    const feedback = this.wheelFeedback;
    if (feedback) {
      const age = now - feedback.lastAt;
      const strength = clamp(1 - age / WHEEL_HIGHLIGHT_MS, 0, 1);
      this.pose.wheel = (feedback.code === "WheelUp" ? 1 : -1) * strength;
      if (age >= bubbleLifetime(feedback.code)) this.finishWheel(now, "completed");
    }
    const toast = this.pose.mouseToast;
    if (toast) {
      if (!this.settings.showKeyBubbles) this.finishMouseToast(now, "setting-disabled");
      else if (now - toast.atMs >= bubbleLifetime(toast.code)) this.finishMouseToast(now, "expired");
    }
  }

  resetInput(hard: boolean): void {
    const pose = this.pose;

    this.capsOn = false;
    this.lookUpUntil = 0;
    pose.capsAlpha = 0;
    pose.pressed.clear();
    pose.buttons.clear();
    pose.flashes.clear();
    pose.bubbles = [];
    pose.mouseToast = undefined;
    pose.wheel = 0;
    this.latestPress.clear();
    this.readyUntil = 0;
    this.keyDirection = 0;

    if (hard) {
      pose.keyboardReady = 0;
      pose.trunk.x = 0;
      pose.trunk.y = 0;
      pose.headLean.x = 0;
      pose.headLean.y = 0;
      pose.gaze.x = 0;
      pose.gaze.y = 0;
      this.trackingGazeX = 0;
      pose.turn = 0;
      pose.headYaw = 0;
      pose.headPitch = 0;
      pose.mouseReach = 0;
      pose.petting = 0;
    }

    this.previousCursor = null;
    this.mouseSample = null;
    this.gripUntil = 0;
  }

  // ---------------------------------------------------------------- 主循环

  update(dtRaw: number, now: number): Pose {
    const dt = clamp(dtRaw, 0, DT_LIMIT);
    const pose = this.pose;
    const frame = this.frame;

    pose.time += dt;

    pose.privacy = Boolean(frame?.privacy || frame?.systemPrivacy || this.settings.privacyMode);
    pose.paused = Boolean(frame?.paused || this.settings.paused);
    if (pose.privacy || pose.paused) {
      const reason = pose.privacy ? "privacy" : "paused";
      this.finishWheel(now, reason);
      this.finishMouseToast(now, reason);
      this.resetInput(true);
    }

    pose.anonymousTyping = Boolean(
      this.settings.privacyMode &&
        frame?.typingActive &&
        !frame?.systemPrivacy &&
        !pose.paused,
    );

    const cursor = frame ? frame.cursor : null;
    const caught = cursor !== null && isOnPet(pose, cursor, this.settings.breed);

    if (cursor !== null) {
      const prev = this.previousCursor;
      const moved = prev ? distance(cursor.x, cursor.y, prev.x, prev.y) : 0;

      if (caught && moved > 0.15 && moved < 110 && !pose.paused) {
        pose.petting = Math.min(1, pose.petting + moved * 0.014);
        this.lastActionAt = now;
      }

      this.previousCursor = cursor;
      this.trackMouse(cursor, caught, now);
    }

    pose.petting = Math.max(0, pose.petting - dt * 0.6);
    this.updateSleep(now);
    if (this.settings.breed === "hambao") this.updateGreeting();

    this.updateCaps(dt, now);
    this.updateBlink(dt, caught);

    const keyTargets = this.collectKeyTargets(now);
    for (const target of [keyTargets.left, keyTargets.right]) {
      if (target) this.readyUntil = Math.max(this.readyUntil, (target.held ? now : target.at) + TYPING_HOLD_MS);
    }
    const keyboardActive = now < this.readyUntil || pose.anonymousTyping;

    this.updateMouseReach(dt, now, frame);
    this.updateMouseFeedback(now);
    this.updatePosture(dt, now, keyboardActive);
    this.updateTypingDiagnostics(now, keyboardActive);

    const blocked = pose.paused || Boolean(frame?.systemPrivacy);
    this.updateIdleMotion(dt);
    this.updateArms(dt, now, keyTargets, blocked);

    pose.active = this.computeActive(keyboardActive);
    return pose;
  }

  private updateSleep(now: number): void {
    const idleMs = now - this.lastActionAt;
    const sleeping = idleMs >= SLEEP_AFTER_MS && !this.pose.paused;
    if (sleeping === this.pose.sleeping) return;

    this.pose.sleeping = sleeping;
    if (sleeping) {
      this.sleepMotion = { id: ++this.nextMotionId, startedAt: now };
      logVisual("sleep-started", {
        motionId: this.sleepMotion.id,
        breed: this.settings.breed,
        idleMs: Math.round(idleMs),
      });
    } else if (this.sleepMotion) {
      logVisual("sleep-ended", {
        motionId: this.sleepMotion.id,
        result: this.pose.paused ? "paused" : "awakened",
        elapsedMs: Math.round(now - this.sleepMotion.startedAt),
      });
      this.sleepMotion = null;
    }
  }

  /** 摸到汉堡时会露舌、摇尾。只记录整段互动的起止，避开连续移动的光标事件。 */
  private updateGreeting(): void {
    const { petting, privacy, sleeping, paused, time } = this.pose;
    if (privacy || paused || sleeping) {
      this.finishGreeting(privacy ? "privacy" : paused ? "paused" : "sleeping");
    } else if (petting > 0.08 && !this.greeting) {
      this.greeting = { id: ++this.nextMotionId, startedAt: time };
      logVisual("greeting-started", {
        breed: "hambao", motionId: this.greeting.id, source: "petting", reducedMotion: this.settings.reducedMotion,
      });
    } else if (petting === 0) {
      this.finishGreeting("settled");
    }
  }

  private finishGreeting(result: string): void {
    if (!this.greeting) return;
    logVisual("greeting-ended", {
      breed: "hambao", motionId: this.greeting.id, result,
      elapsedMs: Math.round((this.pose.time - this.greeting.startedAt) * 1000),
    });
    this.greeting = null;
  }

  private updateCaps(dt: number, now: number): void {
    const pose = this.pose;
    pose.capsAlpha = this.capsOn
      ? Math.min(1, pose.capsAlpha + dt / 0.12)
      : Math.max(0, pose.capsAlpha - dt / 0.12);

    if (pose.privacy || pose.paused || this.settings.reducedMotion) {
      this.lookUpUntil = 0;
      this.finishCapsGlance(now, "cancelled");
    } else if (now >= this.lookUpUntil + CAPS_SETTLE_MS) {
      this.finishCapsGlance(now, "completed");
    }
  }

  private finishCapsGlance(now: number, result: "completed" | "cancelled" | "interrupted"): void {
    const glance = this.capsGlance;
    if (!glance) return;
    this.capsGlance = null;
    logVisual("caps-glance-ended", {
      motionId: glance.id,
      result,
      elapsedMs: Math.round(now - glance.startedAt),
    });
  }

  private updateBlink(dt: number, caught: boolean): void {
    const pose = this.pose;
    const closedAtRest = pose.privacy || pose.sleeping;
    const suppressed = closedAtRest || pose.paused || this.settings.reducedMotion || caught;
    if (suppressed && this.blink) {
      const reason = pose.privacy ? "privacy"
        : pose.sleeping ? "sleeping"
        : pose.paused ? "paused"
        : this.settings.reducedMotion ? "reduced-motion"
        : "hover";
      this.finishBlink(reason);
    }

    if (this.frame?.systemPrivacy) {
      pose.closed = 1;
      return;
    }

    if (pose.time >= this.nextBlinkAt) {
      this.nextBlinkAt = pose.time + BLINK_GAPS[this.blinkIndex % BLINK_GAPS.length];
      this.blinkIndex += 1;
      if (!suppressed) {
        // 从这次实际绘制开始计时，避免空闲轮询跳过闭眼阶段。
        this.blink = { id: ++this.nextMotionId, startedAt: pose.time, startClosed: pose.closed };
        logVisual("blink-started", { motionId: this.blink.id, breed: this.settings.breed, source: "ambient" });
      }
    }

    const blink = this.blink;
    if (!blink) {
      pose.closed = expApproach(pose.closed, closedAtRest ? 1 : 0, 32, dt);
      return;
    }

    const elapsed = pose.time - blink.startedAt;
    const closing = smoothstep(elapsed / BLINK_CLOSE);
    const opening = smoothstep((elapsed - BLINK_OPEN_AT) / BLINK_OPEN);
    pose.closed = lerp(blink.startClosed, 1, closing) * (1 - opening);
    if (elapsed >= BLINK_PERIOD) this.finishBlink("completed");
  }

  private finishBlink(result: "completed" | "privacy" | "sleeping" | "paused" | "reduced-motion" | "hover"): void {
    const blink = this.blink;
    if (!blink) return;
    this.blink = null;
    logVisual("blink-ended", {
      motionId: blink.id,
      result,
      elapsedMs: Math.round((this.pose.time - blink.startedAt) * 1000),
    });
  }

  private trackMouse(
    cursor: { x: number; y: number },
    caught: boolean,
    now: number,
  ): void {
    const prev = this.mouseSample;
    this.mouseSample = cursor;
    if (!prev) return;

    const dx = cursor.x - prev.x;
    const dy = cursor.y - prev.y;
    if (dx === 0 && dy === 0) return;

    // 光标在角色身上移动时，视为抚摸。
    if (caught && this.pose.buttons.size === 0) return;

    // 左右移动时给窗口边缘和键盘外壳留出间距。
    this.lastActionAt = now;
    this.mouseWobble.x = clamp(this.mouseWobble.x + dx * 0.12, -MOUSE_WOBBLE_X, MOUSE_WOBBLE_X);
    this.mouseWobble.y = clamp(this.mouseWobble.y + dy * 0.12, -MOUSE_WOBBLE_Y, MOUSE_WOBBLE_Y);
    this.holdMouse(now, "pointer");
  }

  private holdMouse(now: number, source: GripSource): void {
    if (source !== "pointer" || now >= this.gripUntil) this.gripSource = source;
    this.gripUntil = now + GRIP_HOLD_MS;
  }

  private updateMouseReach(dt: number, now: number, frame: InputFrame | null): void {
    const pose = this.pose;

    this.mouseWobble.x = expApproach(this.mouseWobble.x, 0, 6, dt);
    this.mouseWobble.y = expApproach(this.mouseWobble.y, 0, 6, dt);

    const blocked = pose.paused || Boolean(frame?.systemPrivacy) || pose.anonymousTyping;
    if (!blocked && pose.buttons.size > 0) this.holdMouse(now, "button");
    const reachTarget = now < this.gripUntil && !blocked ? 1 : 0;

    pose.mouseReach = expApproach(pose.mouseReach, reachTarget, 18, dt);

    const targetX = MOUSE_CENTER.x + this.mouseWobble.x;
    const targetY = MOUSE_CENTER.y + this.mouseWobble.y;
    const alpha = this.settings.reducedMotion ? 1 : expAlpha(24, dt);

    pose.mouse.x += (targetX - pose.mouse.x) * alpha;
    pose.mouse.y += (targetY - pose.mouse.y) * alpha;
  }

  private updatePosture(dt: number, now: number, keyboardActive: boolean): void {
    const pose = this.pose;

    if (this.settings.reducedMotion || pose.paused) {
      pose.keyboardReady = 0;
      pose.trunk.x = 0;
      pose.trunk.y = 0;
      pose.headLean.x = 0;
      pose.headLean.y = 0;
      pose.gaze.x = 0;
      pose.gaze.y = 0;
      this.trackingGazeX = 0;
      pose.turn = 0;
      pose.headYaw = 0;
      pose.headPitch = 0;
      return;
    }

    const readyTarget = keyboardActive ? 1 : 0;
    // 压下去快、抬起来慢：反过来的话会像弹簧门
    const readyRate = readyTarget > pose.keyboardReady ? 14 : 5;
    pose.keyboardReady = expApproach(pose.keyboardReady, readyTarget, readyRate, dt);

    const c = pose.keyboardReady;
    const f = pose.mouseReach;
    const rig = this.rig;
    const sideLean = this.settings.breed === "penguin" ? 0.4 : 0.29;

    const trunkX =
      (pose.mouse.x - rig.centerX) * sideLean * f * (1 - 0.48 * c) +
      20 * this.keyDirection * c * (1 - 0.6 * f);
    const trunkY = 13 * f + 22 * c - 9 * f * c;

    pose.trunk.x = expApproach(pose.trunk.x, trunkX, 7.4, dt);
    pose.trunk.y = expApproach(pose.trunk.y, trunkY, 7.4, dt);

    // 头部慢一拍跟上躯干，就是这一点延迟让动作"串"起来
    pose.headLean.x = expApproach(pose.headLean.x, pose.trunk.x, 14, dt);
    pose.headLean.y = expApproach(pose.headLean.y, pose.trunk.y, 14, dt);

    const cursor = pose.sleeping || pose.privacy ? null : this.mouseSample;
    const cx = cursor ? cursor.x : rig.centerX;
    const cy = cursor ? cursor.y : rig.headY;

    const gazeX = softLimit((cx - rig.centerX - pose.headLean.x) / 165, 1);
    const gazeY = softLimit((cy - rig.headY - pose.headLean.y) / 165, 1);

    // 打字时收敛光标追踪；握鼠标时只让设备的实际移动轻微牵动头部。
    const keyboardFocus = c * (1 - f);
    const attention = cursor ? 1 - 0.82 * keyboardFocus : 0;
    const mouseBias = f * 0.32;
    const mouseDirX = (pose.mouse.x - MOUSE_CENTER.x) / MOUSE_WOBBLE_X;
    const mouseDirY = (pose.mouse.y - MOUSE_CENTER.y) / MOUSE_WOBBLE_Y;
    const yawTarget = 0.44 * attention * lerp(gazeX, mouseDirX, mouseBias);
    const pitchTarget = 0.23 * attention * lerp(gazeY, mouseDirY, mouseBias);

    pose.headYaw = expApproach(pose.headYaw, yawTarget, 8, dt);
    pose.headPitch = expApproach(pose.headPitch, pitchTarget, 8, dt);

    // 眼睛比头更早到位，所以给了更高的速率
    const kbdBias = keyboardFocus * 0.85;
    const lookingUp = now < this.lookUpUntil;
    const cursorGazeX = softLimit((cx - rig.centerX) / 170, 1) * 7;
    const cursorGazeY = softLimit((cy - rig.headY) / 170, 1) * 5;
    const gx = lerp(cursorGazeX, 6 * this.keyDirection, kbdBias);
    const gy = lookingUp ? -7 : lerp(cursorGazeY, 5, kbdBias);

    // 上瞥只改眼睛，转身和耳朵继续使用普通视线。
    this.trackingGazeX = expApproach(this.trackingGazeX, gx, 13, dt);
    pose.gaze.x = this.capsGlance
      ? expApproach(pose.gaze.x, lookingUp ? 0 : gx, 13, dt)
      : this.trackingGazeX;
    pose.gaze.y = expApproach(pose.gaze.y, gy, 13, dt);
    pose.turn = expApproach(pose.turn, this.trackingGazeX * 0.7, 6, dt);

    if (!keyboardActive && pose.keyboardReady < 0.002) {
      this.keyDirection = 0;
      this.readyUntil = 0;
    }
  }

  private updateTypingDiagnostics(now: number, keyboardActive: boolean): void {
    const blocked = this.pose.privacy || this.pose.paused || this.settings.reducedMotion;
    const motion = this.typingMotion;
    if (!motion && keyboardActive && !blocked) {
      this.typingMotion = { id: ++this.nextMotionId, startedAt: now };
      logVisual("typing-posture-started", {
        motionId: this.typingMotion.id,
        breed: this.settings.breed,
        source: "keyboard",
      });
    } else if (motion && (blocked || (!keyboardActive && this.pose.keyboardReady < 0.02))) {
      this.typingMotion = null;
      logVisual("typing-posture-ended", {
        motionId: motion.id,
        result: blocked ? "cancelled" : "settled",
        elapsedMs: Math.round(now - motion.startedAt),
      });
    }
  }

  private updateIdleMotion(dt: number): void {
    const pose = this.pose;
    const penguin = this.settings.breed === "penguin";
    if (!penguin) this.updateEars(dt);

    if (this.settings.reducedMotion) {
      pose.breath = 0;
      pose.tail = 0;
      pose.tailTip = 0;
      return;
    }

    this.breathPhase += dt * (pose.sleeping ? 1.25 : 2);
    pose.breath = Math.sin(this.breathPhase) * 1.35;
    if (penguin) return;

    const greeting = this.settings.breed === "hambao" && !pose.sleeping && !pose.privacy && !pose.paused
      ? pose.petting : 0;
    this.tailPhase += dt * ((pose.sleeping ? 0.72 : pose.active ? 2.35 : 1.45) + greeting * 6);
    const amplitude = (pose.sleeping ? 2 : pose.active ? 7 : 5) + greeting * 18;
    pose.tail = expApproach(pose.tail, amplitude * Math.sin(this.tailPhase), 5, dt);
    // 末梢比根部慢，甩起来才有鞭子的感觉
    pose.tailTip = expApproach(pose.tailTip, pose.tail * 1.85, 3, dt);
  }

  private updateEars(dt: number): void {
    const pose = this.pose;
    const reduced = this.settings.reducedMotion;
    const petBias = pose.sleeping ? 5 : 3 * pose.petting;
    const lean = pose.sleeping ? 0 : this.trackingGazeX * 0.65;
    this.earRest.left = reduced ? 0 : expApproach(this.earRest.left, lean - petBias, 12, dt);
    this.earRest.right = reduced ? 0 : expApproach(this.earRest.right, lean + petBias, 12, dt);
    pose.earLeft = this.earRest.left;
    pose.earRight = this.earRest.right;

    if (reduced || pose.paused || pose.sleeping) {
      if (this.earFlick) {
        this.finishEarFlick(reduced ? "reduced-motion" : pose.paused ? "paused" : "sleeping");
      }
      this.nextEarFlickAt = pose.time + EAR_FLICK_DELAY;
      return;
    }

    if (!this.earFlick && pose.time >= this.nextEarFlickAt) {
      const index = this.earFlickId;
      const side = index % 2 === 0 ? "left" : "right";
      this.earFlick = { side, startedAt: pose.time };
      this.earFlickId += 1;
      this.nextEarFlickAt = pose.time + EAR_FLICK_GAPS[index % EAR_FLICK_GAPS.length];
      logVisual("ear-flick-started", { flickId: this.earFlickId, side, source: "ambient" });
    }

    if (!this.earFlick) return;
    const progress = (pose.time - this.earFlick.startedAt) / EAR_FLICK_DURATION;
    if (progress >= 1) {
      this.finishEarFlick("completed");
      return;
    }
    // 耳根固定，耳尖先向里抽一下，再轻轻弹回原位。
    const rotation = -8.6 * bell(progress / 0.60) + 2.1 * bell((progress - 0.56) / 0.44);
    const ear = this.earFlick.side === "left" ? "earLeft" : "earRight";
    pose[ear] += rotation;
  }

  private finishEarFlick(result: "completed" | "reduced-motion" | "paused" | "sleeping" | "character-changed"): void {
    const flick = this.earFlick;
    if (!flick) return;
    this.earFlick = null;
    logVisual("ear-flick-ended", {
      flickId: this.earFlickId,
      side: flick.side,
      result,
      elapsedMs: Math.round((this.pose.time - flick.startedAt) * 1000),
    });
  }

  private collectKeyTargets(now: number): { left: TimedTarget | null; right: TimedTarget | null } {
    const result: { left: TimedTarget | null; right: TimedTarget | null } = {
      left: null,
      right: null,
    };

    const consider = (code: string, held: boolean): void => {
      const target = pawTargetFor(code, this.settings.layout);
      if (!target) return;

      const { id, at } = this.latestPress.get(code) ?? { id: 0, at: -Infinity };
      const slot = target.side;
      const current = result[slot];
      if (current && ((!held && current.held) || id < current.id)) return;

      const lift = this.settings.reducedMotion ? 0 : KEY_LIFT_PX * clamp(1 - (now - at) / KEY_LIFT_MS, 0, 1);
      result[slot] = { p: { x: target.x, y: target.y - lift }, at, id, held };
    };

    for (const code of this.pose.pressed) {
      consider(code, true);
    }

    for (const [code, at] of this.pose.flashes) {
      if (now - at >= KEY_FLASH_MS) {
        this.pose.flashes.delete(code);
        continue;
      }
      consider(code, false);
    }

    if (result.left || result.right) {
      const x =
        result.left && result.right
          ? (result.left.p.x + result.right.p.x) / 2
          : (result.left ?? result.right)!.p.x;
      this.keyDirection = clamp((x - CAT.centerX) / 115, -1, 1);
    }

    return result;
  }

  private updateArms(
    dt: number,
    now: number,
    targets: { left: TimedTarget | null; right: TimedTarget | null },
    blocked: boolean,
  ): void {
    const pose = this.pose;
    const rig = this.rig;
    const snap = this.settings.reducedMotion || blocked;
    const tap = this.settings.reducedMotion ? 0 : Math.sin(pose.time * 14) * 3;
    const reachingMouse = !pose.anonymousTyping && !blocked && pose.mouseReach > 0.12;
    const readyLift = rig.pawReadyLift * pose.keyboardReady;

    const restLeft = {
      x: rig.restLeft.x + pose.trunk.x * 0.5,
      y: rig.restLeft.y + pose.trunk.y * 0.4 + pose.breath - readyLift,
    };
    const restRight = {
      x: rig.restRight.x + pose.trunk.x * 0.5,
      y: rig.restRight.y + pose.trunk.y * 0.4 + pose.breath - readyLift,
    };

    let left = { ...restLeft, pressing: false };
    let right = { ...restRight, pressing: false };

    if (pose.anonymousTyping) {
      left = { x: 201, y: 348 + tap, pressing: true };
      right = { x: 272, y: 350 + tap, pressing: true };
    } else if (blocked) {
      // 冻结在原位
      left = { x: pose.left.x, y: pose.left.y, pressing: false };
      right = { x: pose.right.x, y: pose.right.y, pressing: false };
    } else {
      if (targets.left) left = { x: targets.left.p.x, y: targets.left.p.y, pressing: true };
      if (targets.right) right = { x: targets.right.p.x, y: targets.right.p.y, pressing: true };
      if (reachingMouse) {
        left = { x: pose.mouse.x + 5, y: pose.mouse.y - 4, pressing: false };
      }
    }

    if (reachingMouse && !this.mouseReachMotion) {
      this.mouseReachMotion = { id: ++this.nextMotionId, startedAt: now };
      logVisual("mouse-reach-started", {
        motionId: this.mouseReachMotion.id,
        breed: this.settings.breed,
        paw: "left",
        source: this.gripSource,
      });
    } else if (!reachingMouse && this.mouseReachMotion) {
      logVisual("mouse-reach-ended", {
        motionId: this.mouseReachMotion.id,
        breed: this.settings.breed,
        paw: "left",
        result: pose.paused || pose.privacy ? "cancelled" : "released",
        elapsedMs: Math.round(now - this.mouseReachMotion.startedAt),
      });
      this.mouseReachMotion = null;
    }

    integrateSpring(pose.left, { x: left.x, y: left.y }, dt, {
      ...(left.pressing ? SPRING_CRISP : SPRING_SOFT),
      snap,
    });
    integrateSpring(pose.right, { x: right.x, y: right.y }, dt, {
      ...(right.pressing ? SPRING_CRISP : SPRING_SOFT),
      snap,
    });

    this.pawsSettled =
      Math.abs(pose.left.vx) + Math.abs(pose.left.vy) < 0.8 &&
      Math.abs(pose.right.vx) + Math.abs(pose.right.vy) < 0.8 &&
      Math.abs(pose.left.x - left.x) + Math.abs(pose.left.y - left.y) < 1.5 &&
      Math.abs(pose.right.x - right.x) + Math.abs(pose.right.y - right.y) < 1.5;
  }

  private computeActive(keyboardActive: boolean): boolean {
    const pose = this.pose;

    if (this.earFlick || this.blink || this.capsGlance) return true;
    const closedAtRest = pose.privacy || pose.sleeping;
    if (Math.abs(pose.closed - Number(closedAtRest)) > 0.02) return true;
    if (pose.capsAlpha > 0 && pose.capsAlpha < 1) return true;
    if (keyboardActive) return true;
    if (pose.pressed.size > 0) return true;
    if (pose.buttons.size > 0) return true;
    if (pose.keyboardReady > 0.02) return true;
    if (Math.abs(pose.headLean.x) > 0.5) return true;
    if (pose.petting > 0.03) return true;
    if (pose.mouseReach > 0.02) return true;
    if (pose.mouseToast || pose.wheel !== 0) return true;

    // 爪子还在往目标上走或者还没回位，继续按满帧画
    return !this.pawsSettled;
  }
}

/** 气泡当前应不应该画、画多透明。 */
export function bubbleAlpha(bubble: { atMs: number; code: string }, now: number): number {
  const age = Math.max(0, (now - bubble.atMs) / 1000);
  const life = bubbleLifetime(bubble.code) / 1000;
  const fadeIn = Math.min(1, age * 10);
  const fadeOut = Math.min(1, (life - age) * 3);
  return Math.max(0, Math.min(fadeIn, fadeOut));
}
