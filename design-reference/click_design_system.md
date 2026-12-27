---
name: "Click — Optical Glass"
description: "Professional, muted obsidian-slate optical glassmorphism with soft animated ambient gradients and subtle fine-grain noise texture for a private self-hosted Android camera and backup app."
---

## Overview

Click is a private Android camera app that automatically backs up every capture to a self-hosted Ubuntu server. The interface feels like precision optical hardware: calm, restrained, and professional—with zero neon glows or SaaS-style card clutter. Ambient backgrounds pair deep obsidian-slate with soft, slow-drifting gradients and a subtle fine-grain noise texture.

## Colors

The palette uses deep obsidian-slate neutrals, crisp platinum whites, and muted botanical sage and rose-slate accents. Neon hues are strictly avoided; status colors stay understated and legible.

```yaml
colors:
  sync-sage: "#4E9F76"
  cancel-muted: "#C26D6D"
  glass-white: "#FFFFFF"
  obsidian: "#0A0D12"
  slate-deep: "#11161F"
  light:
    primary: "#2F6B50"
    on-primary: "#FFFFFF"
    primary-container: "#D8EDE2"
    on-primary-container: "#103524"
    secondary: "#4A6357"
    on-secondary: "#FFFFFF"
    secondary-container: "#DCE8E1"
    on-secondary-container: "#24382F"
    error: "#9E4747"
    on-error: "#FFFFFF"
    surface: "#F5F7F6"
    surface-container-low: "#EFF2F0"
    surface-container: "#E8ECEA"
    surface-container-high: "#E0E5E2"
    on-surface: "#14181C"
    on-surface-variant: "#4B5563"
    outline: "#6B7280"
    outline-variant: "#CBD5E1"
  dark:
    primary: "#89C4A5"
    on-primary: "#0E2419"
    primary-container: "#2D5944"
    on-primary-container: "#E2F2E9"
    secondary: "#9FB5AA"
    on-secondary: "#13241C"
    secondary-container: "#23352C"
    on-secondary-container: "#CBDAD2"
    error: "#E5A1A1"
    on-error: "#451212"
    surface: "#0A0D12"
    surface-container-low: "#10151E"
    surface-container: "#161C28"
    surface-container-high: "#1E2636"
    on-surface: "#EDF1F5"
    on-surface-variant: "#94A0B2"
    outline: "#64748B"
    outline-variant: "#283244"
```

## Typography

Clean geometric and neo-grotesque sans-serif typography ensures instant legibility over live camera feeds and dark obsidian surfaces. **Alata** anchors screen titles, **Instrument Sans** carries all UI labels and settings rows, and **Red Hat Mono** formats server URLs, device IDs, timestamps, and sync counters with `tabular-nums`.

```yaml
typography:
  display-lg:
    fontFamily: "Alata"
    fontSize: 36px
    fontWeight: 400
    lineHeight: 42px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Alata"
    fontSize: 28px
    fontWeight: 400
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Alata"
    fontSize: 34px
    fontWeight: 400
    lineHeight: 40px
    letterSpacing: -0.25px
  headline-lg-mobile:
    fontFamily: "Alata"
    fontSize: 22px
    fontWeight: 400
    lineHeight: 28px
    letterSpacing: -0.2px
  title-lg:
    fontFamily: "Instrument Sans"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Instrument Sans"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0.1px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 18px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.4px
  mono-sm:
    fontFamily: "Red Hat Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

Mobile-first Android edge-to-edge layout (`390px` viewport) with generous safe-area top and bottom insets, `16px` horizontal page margins, and a strict `4px` / `8px` spacing rhythm. Settings use flat, collapsible hairline-ruled sections rather than nested card boxes.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 20px
  page-margin: 16px
```

## Elevation & Depth

- **Optical Glass Controls:** Sculptural frosted-glass controls (`backdrop-filter: blur(22px) saturate(150%)`) with crisp `1px` specular rim highlights (`rgba(255, 255, 255, 0.24)`) and natural diffused shadows.
- **Sharp Corner Indicators:** Viewfinder corner icons and status dots remain crisp and unwrapped—no unnecessary container boxes or noisy corner blur halos.
- **Ambient Texture:** Dark screens layer a slow-drifting soft gradient (`18s` ease-in-out) and subtle fine-grain noise texture over `#0A0D12` obsidian-slate.

## Shapes

Generous, smooth radii for interactive pills and photo frames, paired with architectural squircle/beveled forms for camera hardware controls.

```yaml
rounded:
  sm: 8px
  DEFAULT: 12px
  md: 16px
  lg: 22px
  xl: 28px
  full: 9999px
```

## Motion & Micro-interaction

Interactions feel crisp and tactile, while ambient background gradients drift slowly and calmly.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
  surface-exit:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

Concise, calm, and technical-without-jargon. Statuses use direct present-tense labels (`Connected`, `Paired`, `Registered`, `Auto-saving in 4s`). Action buttons use clear verbs (`Test Connection`, `Re-pair / Reconnect Device`, `Cancel`, `Done`). All metrics and timestamps use `tabular-nums` vertically centered with their labels.
