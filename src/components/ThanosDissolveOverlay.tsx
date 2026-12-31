import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  Atlas,
  Canvas,
  Group,
  Image as SkiaImage,
  rect,
  Skia,
  type SkColor,
  type SkImage,
  type SkPoint,
  type SkRect,
  type SkRSXform,
} from '@shopify/react-native-skia';
import { capture, frames, measure, type ViewRef } from 'dissolve-ui';
import * as Haptics from 'expo-haptics';
import {
  cancelAnimation,
  Easing,
  makeMutable,
  runOnJS,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

export interface ThanosDissolveTarget {
  id: string;
  node: ViewRef | null;
}

export interface ThanosDissolveOptions {
  duration?: number;
  haptics?: boolean;
}

interface PreparedTarget {
  key: string;
  image: SkImage;
  x: number;
  y: number;
  w: number;
  h: number;
  pr: number;
  half: number;
  sprites: SkRect[];
  // Flat per-particle buffers: [lx, ly, delay, life, dx, dy, rotVel]
  data: Float32Array;
  count: number;
  seed: number;
}

interface ActiveBatch {
  key: string;
  targets: PreparedTarget[];
  duration: number;
  haptics: boolean;
  onHide: () => void;
  onFinish: () => void;
}

const GLOBAL_PARTICLE_BUDGET = 1200;
const DEFAULT_DURATION_MS = 820;
const SWEEP_SPAN = 0.56;
const PARTICLE_LIFE = 0.42;

function notifyInPlace<T>(sv: SharedValue<T>, value: T) {
  'worklet';
  (sv as unknown as { _value: T })._value = value;
}

function buildPreparedTarget(
  key: string,
  image: SkImage,
  box: { x: number; y: number; width: number; height: number },
  particleBudget: number
): PreparedTarget {
  const w = box.width;
  const h = box.height;
  const iw = image.width();
  const ih = image.height();
  const pr = iw / w;

  const aspect = w / Math.max(1, h);
  const cols = Math.max(8, Math.round(Math.sqrt(particleBudget * aspect)));
  const rows = Math.max(8, Math.round(particleBudget / cols));
  const cellW = w / cols;
  const cellH = h / rows;

  // Fine dust flecks (~2.2-3.8pt) regardless of tile size; intact SkiaImage handles solid region
  const grain = Math.min(3.8, Math.max(2.2, Math.min(cellW, cellH) * 0.65));
  const grainPx = grain * pr;
  const half = grainPx / 2;

  const count = cols * rows;
  const STRIDE = 7;
  const data = new Float32Array(count * STRIDE);
  const sprites: SkRect[] = new Array(count);

  const driftScale = Math.min(1.4, Math.max(0.7, Math.sqrt(w * h) / 150));

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const i = r * cols + c;
      const lx = (c + 0.15 + Math.random() * 0.7) * cellW;
      const ly = (r + 0.15 + Math.random() * 0.7) * cellH;

      const sx = Math.min(Math.max(0, (lx - grain / 2) * pr), Math.max(0, iw - grainPx));
      const sy = Math.min(Math.max(0, (ly - grain / 2) * pr), Math.max(0, ih - grainPx));
      sprites[i] = rect(sx, sy, Math.min(grainPx, iw - sx), Math.min(grainPx, ih - sy));

      const k = i * STRIDE;
      const nx = lx / Math.max(1, w);
      const ny = 1 - ly / Math.max(1, h);
      const wave = Math.sin(lx * 0.08 + ly * 0.06) * 0.035;
      const delay = Math.max(
        0,
        Math.min(SWEEP_SPAN, (nx * 0.74 + ny * 0.26) * 0.46 + wave + Math.random() * 0.11)
      );

      data[k] = lx;
      data[k + 1] = ly;
      data[k + 2] = delay;
      data[k + 3] = PARTICLE_LIFE;
      // Soft breeze drift rightward & slightly upward
      data[k + 4] = (24 + Math.random() * 72 + nx * 16) * driftScale;
      data[k + 5] = (-(12 + Math.random() * 52) + (Math.random() - 0.45) * 18) * driftScale;
      data[k + 6] = (Math.random() - 0.5) * 4.0;
    }
  }

  return {
    key,
    image,
    x: box.x,
    y: box.y,
    w,
    h,
    pr,
    half,
    sprites,
    data,
    count,
    seed: Math.random() * 6.28,
  };
}

const ThanosTargetLayer: React.FC<{
  target: PreparedTarget;
  progress: SharedValue<number>;
}> = ({ target, progress }) => {
  const { image, x, y, w, h, pr, half, sprites, data, count, seed } = target;

  const { transforms, colors, retired } = useMemo(() => {
    const xf: SkRSXform[] = new Array(count);
    const cl: number[] = new Array(count);
    for (let i = 0; i < count; i += 1) {
      xf[i] = Skia.RSXform(0, 0, 0, 0);
      cl[i] = 0;
    }
    return {
      transforms: makeMutable(xf),
      colors: makeMutable(cl),
      retired: new Uint8Array(count),
    };
  }, [count]);

  const { fullPath, emptyPath } = useMemo(
    () => ({
      fullPath: Skia.Path.Polygon(
        [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ],
        true
      ),
      emptyPath: Skia.Path.Make(),
    }),
    [h, w, x, y]
  );

  const clipPath = useDerivedValue(() => {
    const p = progress.value;
    if (p <= 0.001) {
      return fullPath;
    }
    const sweep = p / SWEEP_SPAN;
    if (sweep >= 1.15) {
      return emptyPath;
    }

    const frontX = x + sweep * (w + 24) - 12;
    const steps = 10;
    const right = x + w;
    const pts: SkPoint[] = [{ x: right, y }];
    for (let s = 0; s <= steps; s += 1) {
      const py = y + (s / steps) * h;
      const jag = Math.sin(s * 2.4 + seed) * 10 - (s % 2) * 5;
      const px = Math.max(x, Math.min(right, frontX + jag));
      pts.push({ x: px, y: py });
    }
    pts.push({ x: right, y: y + h });
    return Skia.Path.Polygon(pts, true);
  });

  useAnimatedReaction(
    () => progress.value,
    (p) => {
      if (p <= 0) {
        return;
      }
      const T = transforms.value;
      const K = colors.value;
      const STRIDE = 7;

      for (let i = 0; i < count; i += 1) {
        if (retired[i] === 1) {
          continue;
        }
        const k = i * STRIDE;
        const delay = data[k + 2];
        const life = data[k + 3];
        const t = (p - delay) / life;
        if (t <= 0) {
          continue;
        }
        if (t >= 1) {
          T[i].set(0, 0, 0, 0);
          K[i] = 0;
          retired[i] = 1;
          continue;
        }

        const e = t * t * (1.3 - 0.3 * t);
        const cx = x + data[k] + data[k + 4] * e;
        const cy = y + data[k + 1] + data[k + 5] * e;
        const sc = (1 - 0.72 * t) / pr;
        const rot = data[k + 6] * e;
        const scos = sc * Math.cos(rot);
        const ssin = sc * Math.sin(rot);

        T[i].set(
          scos,
          ssin,
          cx - (scos * half - ssin * half),
          cy - (ssin * half + scos * half)
        );

        const alpha = 1 - t * t * (3 - 2 * t);
        const aByte = alpha <= 0 ? 0 : alpha >= 1 ? 255 : (alpha * 255) | 0;
        K[i] = ((aByte << 24) | 0x00ffffff) >>> 0;
      }

      notifyInPlace(transforms, T);
      notifyInPlace(colors, K);
    }
  );

  const atlasColors = colors as unknown as SharedValue<SkColor[]>;

  return (
    <>
      <Group clip={clipPath}>
        <SkiaImage image={image} x={x} y={y} width={w} height={h} fit="fill" />
      </Group>
      <Atlas
        image={image}
        sprites={sprites}
        transforms={transforms}
        colors={atlasColors}
        colorBlendMode="modulate"
      />
    </>
  );
};

const ThanosBatchCanvas: React.FC<{ batch: ActiveBatch }> = ({ batch }) => {
  const progress = useSharedValue(0);
  const settledRef = useRef(false);

  const handleFinished = useCallback(() => {
    if (settledRef.current) return;
    settledRef.current = true;
    batch.onFinish();
  }, [batch]);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      // Wait for Skia Canvas to paint intact frame 0 over the React views before hiding them
      await frames(3);
      if (cancelled) return;

      batch.onHide();
      if (batch.haptics) {
        try {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
        } catch {
          // Ignore haptics unavailability
        }
      }

      progress.value = withTiming(
        1,
        {
          duration: batch.duration,
          easing: Easing.linear,
        },
        (finished) => {
          if (finished) {
            runOnJS(handleFinished)();
          }
        }
      );
    })();

    return () => {
      cancelled = true;
      cancelAnimation(progress);
      handleFinished();
    };
  }, [batch, handleFinished, progress]);

  useEffect(() => {
    return () => {
      const images = batch.targets.map((t) => t.image);
      if (images.length > 0) {
        void frames(2).then(() => {
          for (const img of images) {
            try {
              img.dispose();
            } catch {
              // Ignore already disposed image
            }
          }
        });
      }
    };
  }, [batch]);

  return (
    <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
      {batch.targets.map((target) => (
        <ThanosTargetLayer
          key={target.key}
          target={target}
          progress={progress}
        />
      ))}
    </Canvas>
  );
};

export function useThanosDissolve(rootRef: React.RefObject<ViewRef | null>) {
  const [batch, setBatch] = useState<ActiveBatch | null>(null);

  const dissolveTargets = useCallback(
    async (
      targets: ThanosDissolveTarget[],
      opts: ThanosDissolveOptions,
      onHide: (startedIds: string[]) => void
    ) => {
      const validTargets = targets.filter(
        (t): t is { id: string; node: ViewRef } => Boolean(t.node)
      );
      if (validTargets.length === 0) {
        return;
      }

      const duration = opts.duration ?? DEFAULT_DURATION_MS;
      const ownedImages: SkImage[] = [];
      let committedToBatch = false;

      try {
        const [rootBox, captured] = await Promise.all([
          measure(rootRef),
          Promise.all(
            validTargets.map(async (t) => ({
              id: t.id,
              shot: await capture({ current: t.node }),
            }))
          ),
        ]);

        const offsetX = rootBox?.x ?? 0;
        const offsetY = rootBox?.y ?? 0;
        const rootHeight = rootBox?.height ?? 0;

        const visibleShots: Array<{
          id: string;
          image: SkImage;
          box: { x: number; y: number; width: number; height: number };
        }> = [];

        for (const { id, shot } of captured) {
          if (!shot) continue;
          const relY = shot.box.y - offsetY;
          if (
            rootHeight > 0 &&
            (relY + shot.box.height <= 0 || relY >= rootHeight)
          ) {
            shot.image.dispose();
            continue;
          }
          ownedImages.push(shot.image);
          visibleShots.push({
            id,
            image: shot.image,
            box: {
              x: shot.box.x - offsetX,
              y: relY,
              width: shot.box.width,
              height: shot.box.height,
            },
          });
        }

        if (visibleShots.length === 0) {
          return;
        }

        const perTargetBudget = Math.max(
          110,
          Math.floor(GLOBAL_PARTICLE_BUDGET / visibleShots.length)
        );
        const preparedTargets: PreparedTarget[] = [];
        const startedIds: string[] = [];

        for (const item of visibleShots) {
          preparedTargets.push(
            buildPreparedTarget(
              `${item.id}-${Date.now()}-${preparedTargets.length}`,
              item.image,
              item.box,
              perTargetBudget
            )
          );
          startedIds.push(item.id);
        }

        committedToBatch = true;
        await new Promise<void>((resolve) => {
          const batchKey = `batch-${Date.now()}-${Math.random()}`;
          setBatch({
            key: batchKey,
            targets: preparedTargets,
            duration,
            haptics: opts.haptics ?? true,
            onHide: () => onHide(startedIds),
            onFinish: () => {
              resolve();
              void frames(2).then(() => {
                setBatch((prev) => (prev?.key === batchKey ? null : prev));
              });
            },
          });
        });
      } catch {
        if (!committedToBatch) {
          for (const img of ownedImages) {
            try {
              img.dispose();
            } catch {
              // Ignore already disposed image
            }
          }
        }
        setBatch(null);
      }
    },
    [rootRef]
  );

  const overlay = batch ? <ThanosBatchCanvas key={batch.key} batch={batch} /> : null;

  return { dissolveTargets, overlay };
}
