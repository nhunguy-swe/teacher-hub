"use client";

import { useEffect, useRef, useCallback } from "react";

export const LUCKY_SOUNDS = {
  wheel: "/sounds/spin-wheel.mp3",
  card: "/sounds/draw-card.mp3",
  flip: "/sounds/flip-card.mp3",
  run: "/sounds/duck-catch.mp3",
  win: "/sounds/win.mp3",
} as const;

interface LuckySoundsOptions {
  spinSrc: string;
  spinDurationMs: number;
  winSrc?: string;
  fadeMs?: number;
}

const logPlayError = (label: string) => (err: unknown) =>
  console.warn(`[sound:${label}] không phát được:`, err);

export function useLuckySounds({
  spinSrc,
  spinDurationMs,
  winSrc = LUCKY_SOUNDS.win,
  fadeMs = 400,
}: LuckySoundsOptions) {
  const spinAudioRef = useRef<HTMLAudioElement | null>(null);
  const winAudioRef = useRef<HTMLAudioElement | null>(null);
  const fadeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadeIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearFadeTimers = useCallback(() => {
    if (fadeTimeoutRef.current) clearTimeout(fadeTimeoutRef.current);
    if (fadeIntervalRef.current) clearInterval(fadeIntervalRef.current);
    fadeTimeoutRef.current = null;
    fadeIntervalRef.current = null;
  }, []);

  useEffect(() => {
    const audio = new Audio(spinSrc);
    audio.preload = "auto";
    audio.addEventListener("error", () =>
      console.warn("[sound:spin] lỗi tải file:", spinSrc, audio.error),
    );
    spinAudioRef.current = audio;
    return () => {
      clearFadeTimers();
      audio.pause();
      spinAudioRef.current = null;
    };
  }, [spinSrc, clearFadeTimers]);

  useEffect(() => {
    const audio = new Audio(winSrc);
    audio.preload = "auto";
    audio.addEventListener("error", () =>
      console.warn("[sound:win] lỗi tải file:", winSrc, audio.error),
    );
    winAudioRef.current = audio;
    return () => {
      audio.pause();
      winAudioRef.current = null;
    };
  }, [winSrc]);

  // Mở khóa tiếng thắng: gọi trong sự kiện click (qua playSpinSound)
  const unlockWinSound = useCallback(() => {
    const audio = winAudioRef.current;
    if (!audio) return;
    audio.muted = true;
    audio
      .play()
      .then(() => {
        audio.pause();
        audio.currentTime = 0;
        audio.muted = false;
      })
      .catch(() => {
        audio.muted = false;
      });
  }, []);

  const playSpinSound = useCallback(() => {
    const audio = spinAudioRef.current;
    if (!audio) return;
    unlockWinSound();
    clearFadeTimers();
    audio.currentTime = 0;
    audio.volume = 1;
    audio.play().catch(logPlayError("spin"));

    fadeTimeoutRef.current = setTimeout(
      () => {
        const steps = 10;
        let step = 0;
        fadeIntervalRef.current = setInterval(() => {
          step++;
          audio.volume = Math.max(0, 1 - step / steps);
          if (step >= steps && fadeIntervalRef.current) {
            clearInterval(fadeIntervalRef.current);
            fadeIntervalRef.current = null;
          }
        }, fadeMs / steps);
      },
      Math.max(0, spinDurationMs - fadeMs),
    );
  }, [clearFadeTimers, unlockWinSound, spinDurationMs, fadeMs]);

  const stopSpinSound = useCallback(() => {
    clearFadeTimers();
    const audio = spinAudioRef.current;
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
    audio.volume = 1;
  }, [clearFadeTimers]);

  const playWinSound = useCallback(() => {
    const audio = winAudioRef.current;
    if (!audio) return;
    // Nếu đang rảnh thì dùng element gốc (đã được mở khóa); đang phát thì clone để chồng tiếng
    if (audio.paused || audio.ended) {
      audio.currentTime = 0;
      audio.volume = 1;
      audio.play().catch(logPlayError("win"));
    } else {
      const clone = audio.cloneNode() as HTMLAudioElement;
      clone.volume = 1;
      clone.play().catch(logPlayError("win-clone"));
    }
  }, []);

  return { playSpinSound, stopSpinSound, playWinSound };
}
