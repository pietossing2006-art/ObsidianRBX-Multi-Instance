import React, { useEffect, useRef } from "react";

interface Props {
  /** 0 = idle, 1 = actively installing, 2 = completed celebration, 3 = uninstall */
  mode: 0 | 1 | 2 | 3;
  progress: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  hue: number;
  size: number;
}

/**
 * Real-time 3D-projected faceted Obsidian octahedron crystal + orbiting shards & energy particles.
 * Accelerates dynamically during installation and triggers a celebration spark burst on completion.
 */
export const ObsidianCrystal: React.FC<Props> = ({ mode, progress }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modeRef = useRef(mode);
  const progressRef = useRef(progress);
  const burstedRef = useRef(false);

  modeRef.current = mode;
  progressRef.current = progress;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = 250;
    const H = 210;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.scale(dpr, dpr);

    // Octahedron diamond vertices (elongated obsidian crystal)
    const vertices: Vec3[] = [
      { x: 0, y: -1.35, z: 0 }, // 0 top
      { x: 0.85, y: 0, z: 0 },  // 1 right
      { x: 0, y: 0, z: 0.85 },  // 2 front
      { x: -0.85, y: 0, z: 0 }, // 3 left
      { x: 0, y: 0, z: -0.85 }, // 4 back
      { x: 0, y: 1.35, z: 0 },  // 5 bottom
    ];

    const faces: [number, number, number][] = [
      [0, 1, 2],
      [0, 2, 3],
      [0, 3, 4],
      [0, 4, 1],
      [5, 2, 1],
      [5, 3, 2],
      [5, 4, 3],
      [5, 1, 4],
    ];

    const sparks: Spark[] = [];
    for (let i = 0; i < 24; i++) {
      sparks.push({
        x: Math.random() * W,
        y: Math.random() * H,
        vx: (Math.random() - 0.5) * 0.35,
        vy: -0.15 - Math.random() * 0.35,
        life: Math.random() * 120,
        maxLife: 100 + Math.random() * 80,
        hue: 255 + Math.random() * 45,
        size: 1 + Math.random() * 1.8,
      });
    }

    let angleY = 0;
    let angleX = 0.28;
    let rafId = 0;

    const rot = (v: Vec3, ay: number, ax: number): Vec3 => {
      const cy = Math.cos(ay);
      const sy = Math.sin(ay);
      const x1 = v.x * cy - v.z * sy;
      const z1 = v.x * sy + v.z * cy;
      const cx = Math.cos(ax);
      const sx = Math.sin(ax);
      const y2 = v.y * cx - z1 * sx;
      const z2 = v.y * sx + z1 * cx;
      return { x: x1, y: y2, z: z2 };
    };

    const draw = () => {
      const m = modeRef.current;
      const pct = progressRef.current;

      ctx.clearRect(0, 0, W, H);
      const cx = W / 2;
      const cy = H / 2 + Math.sin(angleY * 1.3) * 4;

      // Celebration burst once when hitting mode 2
      if (m === 2 && !burstedRef.current) {
        burstedRef.current = true;
        for (let i = 0; i < 36; i++) {
          const a = (Math.PI * 2 * i) / 36 + Math.random() * 0.2;
          const spd = 1.4 + Math.random() * 2.8;
          sparks.push({
            x: cx,
            y: cy,
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd,
            life: 0,
            maxLife: 55 + Math.random() * 30,
            hue: i % 2 === 0 ? 158 : 268,
            size: 1.8 + Math.random() * 2.2,
          });
        }
      } else if (m !== 2) {
        burstedRef.current = false;
      }

      // Ambient crystal aura
      const auraColor =
        m === 2
          ? "rgba(52, 211, 153, 0.26)"
          : m === 3
          ? "rgba(244, 63, 94, 0.24)"
          : "rgba(139, 92, 246, 0.30)";
      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 88);
      grad.addColorStop(0, auraColor);
      grad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, 88, 0, Math.PI * 2);
      ctx.fill();

      // Orbiting energy ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angleY * 0.45);
      ctx.scale(1, 0.36);
      ctx.strokeStyle =
        m === 2
          ? "rgba(52, 211, 153, 0.35)"
          : m === 3
          ? "rgba(251, 113, 133, 0.3)"
          : "rgba(167, 139, 250, 0.3)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, 0, 74, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Project & depth-sort faces
      const transformed = vertices.map((v) => rot(v, angleY, angleX));
      const scale = 52;
      const projected = transformed.map((v) => {
        const persp = 4.2 / (4.2 - v.z);
        return {
          x: cx + v.x * scale * persp,
          y: cy + v.y * scale * persp,
          z: v.z,
        };
      });

      const sortedFaces = faces
        .map((f) => {
          const [i0, i1, i2] = f;
          const v0 = transformed[i0];
          const v1 = transformed[i1];
          const v2 = transformed[i2];
          // Face normal for specular lighting
          const ux = v1.x - v0.x,
            uy = v1.y - v0.y,
            uz = v1.z - v0.z;
          const vx = v2.x - v0.x,
            vy = v2.y - v0.y,
            vz = v2.z - v0.z;
          const nx = uy * vz - uz * vy;
          const ny = uz * vx - ux * vz;
          const nz = ux * vy - uy * vx;
          const len = Math.hypot(nx, ny, nz) || 1;
          const light = Math.max(
            0.12,
            (-0.4 * nx - 0.65 * ny + 0.65 * nz) / len
          );
          return {
            f,
            avgZ: (v0.z + v1.z + v2.z) / 3,
            light,
            nz,
          };
        })
        .sort((a, b) => a.avgZ - b.avgZ);

      for (const { f, light } of sortedFaces) {
        const p0 = projected[f[0]];
        const p1 = projected[f[1]];
        const p2 = projected[f[2]];
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.closePath();

        if (m === 2) {
          ctx.fillStyle = `rgba(${Math.round(28 + 52 * light)}, ${Math.round(
            135 + 100 * light
          )}, ${Math.round(125 + 85 * light)}, 0.72)`;
          ctx.strokeStyle = `rgba(167, 243, 208, ${0.28 + 0.5 * light})`;
        } else if (m === 3) {
          ctx.fillStyle = `rgba(${Math.round(145 + 95 * light)}, ${Math.round(
            32 + 45 * light
          )}, ${Math.round(68 + 55 * light)}, 0.72)`;
          ctx.strokeStyle = `rgba(253, 164, 175, ${0.28 + 0.5 * light})`;
        } else {
          const boost = m === 1 ? 0.2 + (pct / 100) * 0.25 : 0;
          ctx.fillStyle = `rgba(${Math.round(78 + 122 * (light + boost))}, ${Math.round(
            44 + 78 * (light + boost)
          )}, ${Math.round(180 + 75 * light)}, 0.74)`;
          ctx.strokeStyle = `rgba(216, 180, 254, ${0.28 + 0.55 * light})`;
        }
        ctx.lineWidth = 1.1;
        ctx.fill();
        ctx.stroke();
      }

      // Floating sparks
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.x += s.vx;
        s.y += s.vy;
        s.life += 1;
        const alpha = Math.sin((s.life / s.maxLife) * Math.PI);
        if (s.life >= s.maxLife) {
          if (sparks.length > 26) {
            sparks.splice(i, 1);
            continue;
          }
          s.x = Math.random() * W;
          s.y = H + 4;
          s.life = 0;
        }
        ctx.fillStyle = `hsla(${s.hue}, 92%, 76%, ${Math.max(0, alpha * 0.8)})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
        ctx.fill();
      }

      const speed = m === 1 ? 0.055 : m === 2 ? 0.022 : 0.013;
      angleY += speed;
      angleX = 0.28 + Math.sin(angleY * 0.5) * 0.14;
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: 250, height: 210 }}
      className="mx-auto pointer-events-none"
    />
  );
};
