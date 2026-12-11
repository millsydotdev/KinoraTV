'use client';
import { jsx as _jsx } from "react/jsx-runtime";
import { useEffect, useRef } from 'react';
import { drawDom } from './dom-snapshot';
import { getGlassEngine, rgbCss, surfaceColorOf } from './engine';
const OPTION_UNITS = 80;
const OPTICS = (OPTION_UNITS * 1.35) / 120;
const TINT = 0.82;
export function GlassBadge({ className = '' }) {
    const canvasRef = useRef(null);
    useEffect(() => {
        const canvas = canvasRef.current;
        const host = canvas?.parentElement;
        const ctx = canvas?.getContext('2d');
        const engine = getGlassEngine();
        if (!canvas || !host?.parentElement || !ctx || !engine)
            return;
        let w = 0;
        let h = 0;
        let surface = [1, 1, 1];
        let paint = 'blue';
        const snap = { canvas: document.createElement('canvas'), small: document.createElement('canvas'), stale: true, at: 0 };
        const measure = () => {
            w = host.offsetWidth;
            h = host.offsetHeight;
            const s = engine.resolveColor(surfaceColorOf(host.parentElement));
            surface = [s[0], s[1], s[2]];
            const had = 'glassReady' in host.dataset;
            if (had)
                delete host.dataset.glassReady;
            const st = getComputedStyle(host);
            const p = engine.resolveColor(st.backgroundColor);
            if (had)
                host.dataset.glassReady = '';
            paint = rgbCss([p[0], p[1], p[2]]);
            snap.stale = true;
        };
        const view = {
            canvas,
            ctx,
            dirty: true,
            visible: false,
            step: () => false,
            lens: (refresh) => {
                if (refresh || !w)
                    measure();
                if (w < 2 || h < 2)
                    return null;
                const padX = 6;
                const padTop = 8;
                const padBottom = Math.round(h * 0.9 + 6);
                const box = host.getBoundingClientRect();
                return {
                    left: -padX,
                    top: -padTop,
                    width: w + 2 * padX,
                    height: h + padTop + padBottom,
                    unit: h / OPTION_UNITS,
                    cx: padX + w / 2,
                    cy: padTop + h / 2,
                    hx: w / 2,
                    hy: h / 2,
                    radius: 999,
                    bodyX: 0,
                    bevel: OPTION_UNITS * 0.42,
                    shadow: 0.1,
                    shadowSoftness: 30 * OPTICS,
                    shadowOffset: 12 * OPTICS,
                    strength: 1,
                    color: surface,
                    surface,
                    edgeClear: 0,
                    refraction: {
                        paint: (back) => {
                            const dpr = back.getTransform().a;
                            back.translate(padX, padTop);
                            const now = performance.now();
                            const W = back.canvas.width;
                            const H = back.canvas.height;
                            if (snap.stale || now - snap.at > 500) {
                                snap.stale = false;
                                snap.at = now;
                                const sw = Math.max(1, Math.round(W / 4));
                                const sh = Math.max(1, Math.round(H / 4));
                                snap.small.width = sw;
                                snap.small.height = sh;
                                const sc = snap.small.getContext('2d');
                                if (sc) {
                                    sc.setTransform(dpr / 4, 0, 0, dpr / 4, (padX * dpr) / 4, (padTop * dpr) / 4);
                                    sc.fillStyle = rgbCss(surface);
                                    sc.fillRect(-padX, -padTop, W, H);
                                    const root = host.parentElement;
                                    drawDom(sc, root, {
                                        origin: { left: box.left, top: box.top },
                                        region: { left: box.left - padX, top: box.top - padTop, right: box.right + padX, bottom: box.bottom + padBottom },
                                        skip: (el) => el === host || el.hasAttribute('data-glass-skip'),
                                        onStale: () => {
                                            snap.stale = true;
                                            view.dirty = true;
                                            engine.wake();
                                        },
                                    });
                                }
                            }
                            back.save();
                            back.setTransform(1, 0, 0, 1, 0, 0);
                            back.imageSmoothingQuality = 'high';
                            back.drawImage(snap.small, 0, 0, W, H);
                            back.restore();
                            back.globalAlpha = TINT;
                            back.fillStyle = paint;
                            back.fillRect(-padX, -padTop, w + 2 * padX, h + padTop + padBottom);
                            back.globalAlpha = 1;
                        },
                        refract: 22 * OPTICS,
                        magnify: 0.1,
                        dispersion: 0.12,
                        blurCenter: 0,
                        blurEdge: 2.2,
                        frost: 0,
                    },
                    cursorLight: false,
                    pointerLight: false,
                    screenX: box.left + w / 2,
                    screenY: box.top + h / 2,
                };
            },
            drawn: () => {
                host.dataset.glassReady = '';
            },
            lost: () => {
                delete host.dataset.glassReady;
            },
        };
        const dirty = () => {
            view.dirty = true;
            engine.wake();
        };
        const io = new IntersectionObserver(([entry]) => {
            view.visible = entry.isIntersecting;
            dirty();
        });
        io.observe(host);
        const ro = new ResizeObserver(dirty);
        ro.observe(host);
        const parent = host.offsetParent;
        if (parent)
            ro.observe(parent);
        engine.add(view);
        return () => {
            engine.remove(view);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            io.disconnect();
            ro.disconnect();
            delete host.dataset.glassReady;
        };
    }, []);
    return (_jsx("span", { "data-glass-host": "", className: className, "aria-hidden": "true", children: _jsx("canvas", { ref: canvasRef, "aria-hidden": true }) }));
}
export default GlassBadge;
