import React, { useEffect, useRef, useState } from 'react';
import { fmtAngka, fmtPersen, fmtRp } from '../lib/format';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function canHoverFinePointer(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

export interface MagneticButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Subtle cursor pull strength (0.12–0.3 recommended for enterprise UI) */
  strength?: number;
  /** Maximum pixel translation in any direction */
  maxOffset?: number;
}

/**
 * Tactile enterprise button with subtle cursor-following magnetic displacement.
 * Automatically disables motion on touch devices and when prefers-reduced-motion is active.
 */
export function MagneticButton({
  strength = 0.22,
  maxOffset = 7,
  className = '',
  style,
  disabled,
  children,
  onPointerMove,
  onPointerLeave,
  ...rest
}: MagneticButtonProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [hovered, setHovered] = useState(false);

  const clamp = (val: number) => Math.max(-maxOffset, Math.min(maxOffset, val));

  function handlePointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    onPointerMove?.(e);
    if (disabled || !ref.current || prefersReducedMotion() || !canHoverFinePointer()) return;
    const rect = ref.current.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    setHovered(true);
    setOffset({ x: clamp(dx * strength), y: clamp(dy * strength) });
  }

  function handlePointerLeave(e: React.PointerEvent<HTMLButtonElement>) {
    onPointerLeave?.(e);
    setHovered(false);
    setOffset({ x: 0, y: 0 });
  }

  useEffect(() => {
    if (disabled) {
      setHovered(false);
      setOffset({ x: 0, y: 0 });
    }
  }, [disabled]);

  const innerX = offset.x * 0.45;
  const innerY = offset.y * 0.45;

  return (
    <button
      ref={ref}
      disabled={disabled}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={{
        ...style,
        transform: `translate3d(${offset.x.toFixed(2)}px, ${offset.y.toFixed(2)}px, 0)`,
        transition: hovered
          ? 'transform 120ms cubic-bezier(0.22, 1, 0.36, 1), background-color 180ms ease, border-color 180ms ease, box-shadow 180ms ease, opacity 180ms ease'
          : 'transform 380ms cubic-bezier(0.22, 1, 0.36, 1), background-color 180ms ease, border-color 180ms ease, box-shadow 180ms ease, opacity 180ms ease',
        willChange: 'transform',
      }}
      className={`magnetic-btn ${className}`}
      {...rest}
    >
      <span
        className="inline-flex items-center justify-center gap-[inherit]"
        style={{
          transform: `translate3d(${innerX.toFixed(2)}px, ${innerY.toFixed(2)}px, 0)`,
          transition: hovered
            ? 'transform 120ms cubic-bezier(0.22, 1, 0.36, 1)'
            : 'transform 380ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {children}
      </span>
    </button>
  );
}

export interface NumberTickerProps {
  value: number | null | undefined;
  format?: 'number' | 'currency' | 'percent';
  formatter?: (n: number) => string;
  duration?: number;
  className?: string;
  placeholder?: string;
}

/**
 * Smooth rolling numeric ticker with tabular numeral stability.
 * Interpolates smoothly from the previously rendered value on updates.
 */
export function NumberTicker({
  value,
  format = 'number',
  formatter,
  duration = 620,
  className = '',
  placeholder = '-',
}: NumberTickerProps) {
  const isValid = value !== null && value !== undefined && Number.isFinite(Number(value));
  const target = isValid ? Number(value) : 0;

  const [display, setDisplay] = useState<number>(() => (prefersReducedMotion() ? target : 0));
  const currentRef = useRef<number>(prefersReducedMotion() ? target : 0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isValid) return;

    if (prefersReducedMotion()) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const from = currentRef.current;
    if (Math.abs(target - from) < 0.001) {
      currentRef.current = target;
      setDisplay(target);
      return;
    }

    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      // Ease-out quartic settling for crisp executive readout
      const eased = 1 - Math.pow(1 - progress, 4);
      const next = from + (target - from) * eased;
      currentRef.current = next;
      setDisplay(next);

      if (progress < 1) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        currentRef.current = target;
        setDisplay(target);
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [target, isValid, duration]);

  if (!isValid) {
    return <span className={`tabular-nums ${className}`}>{placeholder}</span>;
  }

  let text: string;
  if (formatter) {
    text = formatter(display);
  } else if (format === 'currency') {
    text = fmtRp(display);
  } else if (format === 'percent') {
    text = fmtPersen(display);
  } else {
    text = fmtAngka(display);
  }

  return <span className={`tabular-nums ${className}`}>{text}</span>;
}
