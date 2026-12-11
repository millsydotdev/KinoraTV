'use client';
import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Button } from '@ui-sdk/react/button';
import { Children, cloneElement } from 'react';
import { GlassLayer, GlassSwap } from './glass-layer';
const sizes = {
    sm: 'h-8 gap-1.5 px-4 text-[13px] [&_svg]:size-3.5',
    md: 'h-10 gap-2 px-5 text-sm [&_svg]:size-4',
    lg: 'h-12 gap-2 px-6 text-[15px] [&_svg]:size-[18px]',
    xl: 'h-16 gap-2.5 px-8 text-lg [&_svg]:size-5',
};
const fallback = {
    clear: 'border border-black/10 bg-white/60 text-neutral-900 shadow-sm backdrop-blur-md dark:border-white/15 dark:bg-white/10 dark:text-white data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900',
    tinted: '',
};
export function GlassButton({ children, material = 'clear', size = 'md', icon, iconPosition = 'end', tint, pull = true, asChild = false, tempo, className = '', type = 'button', ...rest }) {
    const own = asChild ? `${Children.only(children).props.className ?? ''} ${className}` : className;
    const corners = /(^|\s)!?rounded-/.test(own) ? '' : 'rounded-full';
    const classes = `inline-flex shrink-0 cursor-pointer items-center justify-center ${corners} font-semibold whitespace-nowrap select-none outline-none focus-visible:ring-2 focus-visible:ring-[#3291FF] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:opacity-40 [&_svg]:shrink-0 ${sizes[size]} ${fallback[material]}`;
    const content = (label) => (_jsxs(_Fragment, { children: [_jsx(GlassLayer, { material: material, tint: tint, pull: pull }), icon && iconPosition === 'start' && _jsx(GlassSwap, { children: icon }), _jsx(GlassSwap, { children: label }), icon && iconPosition === 'end' && _jsx(GlassSwap, { children: icon })] }));
    if (asChild) {
        const child = Children.only(children);
        return cloneElement(child, { ...rest, 'data-glass-host': '', 'data-glass-tempo': tempo, className: `${classes} ${child.props.className ?? ''} ${className}` }, content(child.props.children));
    }
    return (_jsx(Button, { "data-glass-host": "", "data-glass-tempo": tempo, type: type, className: `${classes} ${className}`, ...rest, children: content(children) }));
}
export default GlassButton;
