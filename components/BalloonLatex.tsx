'use client';

import { useEffect, useRef } from 'react';

type Color = readonly [number, number, number];
/** The color shows how many minutes are at stake, not the pop chance, which is always 1 in 3. */
type Tone = 'green' | 'yellow' | 'orange' | 'red';
type Pose = {
  curves: readonly number[];
  width: number;
  height: number;
  fold: number;
  alpha: number;
  color: Color;
};

const palettes: Record<Tone, Color> = {
  green: [88, 204, 119],
  yellow: [255, 193, 69],
  orange: [255, 138, 61],
  red: [255, 77, 109],
};

const center = 100;
const neck = 192;
const dark: Color = [22, 23, 42];
const light: Color = [255, 249, 235];
const popDuration = 255;
const popSplit = 34;
const fragments = [
  { direction: -.12, speed: .94, width: 15, twist: .9 },
  { direction: -.78, speed: 1, width: 19, twist: -1.4 },
  { direction: -1.46, speed: .76, width: 12, twist: 1.9 },
  { direction: -2.34, speed: .9, width: 18, twist: -1.3 },
  { direction: 3.03, speed: 1, width: 14, twist: 1.4 },
  { direction: 2.17, speed: .82, width: 12, twist: -.9 },
] as const;
const folded = [
  95, 185, 94, 180, 88, 177,
  76, 176, 66, 171, 66, 164,
  66, 158, 74, 153, 81, 158,
  88, 158, 97, 165, 101, 169,
  108, 174, 106, 180, 105, 184,
  104, 188, 104, 190, 104, 192,
] as const;

export function balloonTone(pumps: number): Tone {
  if (pumps >= 6) return 'red';
  if (pumps >= 4) return 'orange';
  if (pumps >= 2) return 'yellow';
  return 'green';
}

export function balloonInk(tone: Tone) {
  return rgb(palettes[tone]);
}

function between(a: number, b: number, mix: number) {
  return a + (b - a) * mix;
}

function colorBetween(a: Color, b: Color, mix: number): Color {
  return [between(a[0], b[0], mix), between(a[1], b[1], mix), between(a[2], b[2], mix)];
}

function rgb(color: Color, alpha = 1) {
  return `rgba(${Math.round(color[0])}, ${Math.round(color[1])}, ${Math.round(color[2])}, ${alpha})`;
}

function inflatedPose(width: number, height: number, color: Color): Pose {
  const x = (fraction: number) => center + width * fraction;
  const y = (fraction: number) => neck - height * fraction;
  return {
    curves: [
      95, 185, 94, y(.14), x(-.20), y(.17),
      x(-.44), y(.23), x(-.54), y(.53), x(-.50), y(.69),
      x(-.48), y(.87), x(-.26), y(1), x(-.02), y(1),
      x(.25), y(1), x(.49), y(.88), x(.50), y(.69),
      x(.53), y(.53), x(.38), y(.24), x(.20), y(.17),
      106, y(.14), 104, 185, 104, neck,
    ],
    width, height, color, fold: 0, alpha: 1,
  };
}

function poseFor(pumps: number, popped: boolean): Pose {
  const color = palettes[balloonTone(pumps)];
  if (!pumps || popped) {
    return { curves: folded, width: 43, height: 39, color: colorBetween(color, dark, .44), fold: 1, alpha: popped ? 0 : 1 };
  }
  const expansion = 1 - Math.exp(-.27 * pumps);
  return inflatedPose(90 + 60 * expansion, 110 + 72 * expansion, color);
}

function blend(from: Pose, to: Pose, mix: number): Pose {
  return {
    curves: from.curves.map((coordinate, index) => between(coordinate, to.curves[index], mix)),
    width: between(from.width, to.width, mix),
    height: between(from.height, to.height, mix),
    color: colorBetween(from.color, to.color, mix),
    fold: between(from.fold, to.fold, mix),
    alpha: between(from.alpha, to.alpha, mix),
  };
}

function paint(context: CanvasRenderingContext2D, pose: Pose) {
  context.clearRect(0, 0, 200, 200);
  if (pose.alpha <= 0) return;
  const { curves, width, height, color, fold, alpha } = pose;
  context.save();
  context.globalAlpha = alpha;
  context.beginPath();
  context.moveTo(96, neck);
  for (let index = 0; index < curves.length; index += 6) {
    context.bezierCurveTo(curves[index], curves[index + 1], curves[index + 2], curves[index + 3], curves[index + 4], curves[index + 5]);
  }
  context.closePath();

  const shineX = center - width * .23;
  const shineY = neck - height * .83;
  const surface = context.createRadialGradient(shineX, shineY, 0, center, neck - height * .54, Math.max(width, height) * .72);
  surface.addColorStop(0, rgb(colorBetween(color, light, .44)));
  surface.addColorStop(.38, rgb(color));
  surface.addColorStop(.79, rgb(colorBetween(color, dark, .58)));
  surface.addColorStop(1, rgb(colorBetween(color, dark, .82)));
  context.fillStyle = surface;
  context.fill();
  context.lineWidth = 1.1;
  context.strokeStyle = rgb(colorBetween(color, light, .43), .65);
  context.stroke();
  context.clip();

  context.save();
  context.translate(shineX, shineY + 5);
  context.rotate(-.58);
  context.scale(1, .47);
  const reflection = context.createRadialGradient(0, 0, 0, 0, 0, Math.max(6, width * .17));
  reflection.addColorStop(0, rgb(light, .54 - fold * .32));
  reflection.addColorStop(1, rgb(light, 0));
  context.fillStyle = reflection;
  context.fillRect(-width, -width, width * 2, width * 2);
  context.restore();

  if (fold > .01) {
    context.beginPath();
    context.moveTo(68, 162);
    context.bezierCurveTo(79, 153, 78, 174, 97, 176);
    context.moveTo(76, 159);
    context.quadraticCurveTo(92, 163, 96, 171);
    context.strokeStyle = rgb(dark, .64 * fold);
    context.lineWidth = 1.8;
    context.stroke();
  }
  context.restore();
}

function paintTear(context: CanvasRenderingContext2D, pose: Pose, tension: number) {
  const y = neck - pose.height * .63;
  const x = center + pose.width * .23;
  context.save();
  context.beginPath();
  context.moveTo(x - 9, y - 13);
  context.lineTo(x - 1, y - 4);
  context.lineTo(x - 3, y + 2);
  context.lineTo(x + 5, y + 10);
  context.lineWidth = 1.55;
  context.lineCap = 'round';
  context.strokeStyle = rgb(colorBetween(pose.color, light, .68), tension * .9);
  context.stroke();
  context.restore();
}

function paintBurst(context: CanvasRenderingContext2D, source: Pose, elapsed: number) {
  const progress = Math.min(1, elapsed / (popDuration - popSplit));
  const reach = 1 - (1 - progress) ** 2.6;
  const y = neck - source.height * .63;
  const wide = Math.min(88, source.width * .78);
  const tall = Math.min(y - 9, 198 - y, source.height * .64);
  const ring = Math.min(1, elapsed / 122);
  const edge = colorBetween(source.color, light, .53);

  if (ring < 1) {
    const radius = .44 + .56 * (1 - (1 - ring) ** 2);
    context.save();
    context.lineWidth = 2.4 - ring * 1.5;
    context.lineCap = 'round';
    context.strokeStyle = rgb(edge, .56 * (1 - ring));
    context.beginPath();
    context.ellipse(center - 2, y - 2, wide * radius, tall * radius, -.07, -2.93, -1.78);
    context.stroke();
    context.beginPath();
    context.ellipse(center + 2, y + 4, wide * radius, tall * radius * .86, .11, -.44, .39);
    context.stroke();
    context.restore();
  }

  for (const { direction, speed, width, twist } of fragments) {
    const distance = (.34 + .66 * reach) * speed;
    const x = center + Math.cos(direction) * wide * distance;
    const top = y + Math.sin(direction) * tall * distance + 24 * progress * progress;
    const fade = 1 - Math.max(0, (progress - .38) / .62);
    const size = width * (.7 + source.width / 440) * (1 - .29 * progress);
    context.save();
    context.translate(x, top);
    context.rotate(direction + twist * progress);
    context.globalAlpha = fade;
    context.beginPath();
    context.moveTo(-size * .54, -size * .1);
    context.quadraticCurveTo(-size * .19, -size * .44, size * .51, -size * .25);
    context.lineTo(size * .25, -size * .08);
    context.lineTo(size * .48, size * .03);
    context.lineTo(size * .15, size * .16);
    context.lineTo(size * .04, size * .35);
    context.lineTo(-size * .1, size * .25);
    context.quadraticCurveTo(-size * .43, size * .31, -size * .54, -size * .1);
    context.fillStyle = rgb(source.color);
    context.fill();
    context.beginPath();
    context.moveTo(-size * .45, -size * .15);
    context.quadraticCurveTo(-size * .17, -size * .35, size * .26, -size * .28);
    context.lineWidth = 1.3;
    context.strokeStyle = rgb(edge, .82);
    context.stroke();
    context.restore();
  }
}

export default function BalloonLatex({ pumps, popped, animate, delay }: {
  pumps: number;
  popped: boolean;
  animate: boolean;
  delay: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef(0);
  const drawn = useRef<Pose | null>(null);
  const previous = useRef<{ pumps: number; popped: boolean } | null>(null);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    const last = previous.current;
    if (last?.pumps === pumps && last.popped === popped) return;
    previous.current = { pumps, popped };
    cancelAnimationFrame(frame.current);
    context.setTransform(2, 0, 0, 2, 0, 0);
    const to = poseFor(pumps, popped);
    const from = drawn.current;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const draw = (pose: Pose) => {
      drawn.current = pose;
      paint(context, pose);
    };
    if (!animate || !from || reduceMotion.matches) {
      draw(to);
      return;
    }

    const first = !popped && last?.pumps === 0;
    const duration = popped ? popDuration : first ? 245 : 185;
    const shoulders = first ? inflatedPose(to.width * .59, to.height * 1.02, colorBetween(from.color, to.color, .48)) : to;
    const settle = popped ? to : inflatedPose(to.width * 1.023, to.height * 1.007, to.color);
    const tensioned = popped && from.fold < .01 ? inflatedPose(from.width * .965, from.height * 1.02, from.color) : from;
    const start = performance.now() + delay;
    const animateFrame = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - start) / duration));
      if (progress >= 1 || reduceMotion.matches) {
        draw(to);
        return;
      }
      if (progress > 0) {
        if (popped) {
          const elapsed = now - start;
          if (elapsed < popSplit) {
            const tension = elapsed / popSplit;
            draw(blend(from, tensioned, tension));
            paintTear(context, from, tension);
          } else {
            const sinceSplit = elapsed - popSplit;
            draw(blend(tensioned, to, Math.min(1, sinceSplit / 32)));
            paintBurst(context, from, sinceSplit);
          }
        }
        else if (first && progress < .27) draw(blend(from, shoulders, progress / .27));
        else if (progress < .73) {
          const phase = first ? (progress - .27) / .46 : progress / .73;
          draw(blend(first ? shoulders : from, settle, 1 - (1 - phase) ** 2));
        } else draw(blend(settle, to, 1 - (1 - (progress - .73) / .27) ** 2));
      }
      frame.current = requestAnimationFrame(animateFrame);
    };
    frame.current = requestAnimationFrame(animateFrame);
  }, [pumps, popped, animate, delay]);

  return <div
    data-balloon-art
    data-tone={balloonTone(pumps)}
    data-slack={pumps === 0 || undefined}
    data-grow={animate && !popped || undefined}
    data-burst={animate && popped || undefined}
    data-popped={popped || undefined}
    data-pose-width={poseFor(pumps, popped).width.toFixed(2)}
  >
    <canvas ref={canvas} width={400} height={400} />
  </div>;
}
