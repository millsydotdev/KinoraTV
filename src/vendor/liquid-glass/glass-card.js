'use client';
import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useMemo } from 'react';
import { GlassLayer } from './glass-layer';
const CARD_OPTICS = {
    bendMode: 'radial',
    borderColor: '#000000',
    borderAlpha: 0,
    borderWidth: 0.95,
    outlineColor: '#000000',
    outlineAlpha: 0,
    outlineWidth: 0.1,
    frostMix: 1,
    frostEdge: 1,
    saturation: 1.5,
    refraction: 1,
    bendDepth: 0.7,
    bendCurve: 12,
    dispersion: 0,
    magnify: 0,
    light: 0,
    cursorLight: false,
    shadow: 0,
};
const SHADOW = '0 16.5px 36px rgba(0, 0, 0, 0.08), 0 26.4px 55.9px rgba(0, 0, 0, 0.08)';
const TINT = 0.85;
const DARK = { tintColor: '#282828', tint: 0.62, borderColor: '#ffffff', borderAlpha: 0.45, outlineColor: '#000000', outlineAlpha: 0.17 };
const BLUR = 3;
const fallback = {
    clear: 'border border-transparent bg-white/(--glass-card-tint) text-neutral-900 backdrop-blur-(--glass-card-blur) backdrop-saturate-150 dark:border-white/45 dark:bg-[#282828]/(--glass-card-tint-dark) dark:text-white data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900',
    tinted: '',
};
export function GlassCard({ children, material = 'clear', tint, blur = BLUR, live = false, optics, className = '', style, ...rest }) {
    const corners = /(^|\s)!?rounded-/.test(className) ? '' : 'rounded-[28px]';
    const look = {
        '--glass-card-tint': `${Math.min(1, Math.max(0, tint ?? TINT)) * 100}%`,
        '--glass-card-tint-dark': `${Math.min(1, Math.max(0, tint ?? DARK.tint)) * 100}%`,
        '--glass-card-blur': `${Math.max(0, blur)}px`,
    };
    const glass = useMemo(() => ({
        ...CARD_OPTICS,
        ...optics,
        dark: {
            tintColor: DARK.tintColor,
            tint: tint ?? DARK.tint,
            borderColor: optics?.borderColor ?? DARK.borderColor,
            borderAlpha: optics?.borderAlpha ?? DARK.borderAlpha,
            outlineColor: optics?.outlineColor ?? DARK.outlineColor,
            outlineAlpha: optics?.outlineAlpha ?? DARK.outlineAlpha,
            ...optics?.dark,
        },
    }), [optics, tint]);
    return (_jsxs("div", { "data-glass-host": "", className: `${corners} ${fallback[material]} ${className}`, style: { ...look, ...style }, ...rest, children: [_jsx(GlassLayer, { material: material, tint: tint ?? TINT, blur: blur, live: live, swell: false, optics: glass }), _jsx("span", { "aria-hidden": true, className: "pointer-events-none absolute inset-0 rounded-[inherit]", style: { zIndex: -2, boxShadow: SHADOW } }), children] }));
}
export default GlassCard;
