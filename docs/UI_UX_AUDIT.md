# COMPREHENSIVE UI/UX AUDIT & DESIGN SYSTEM SPECIFICATION

**Project:** MoonStomper (Where Winds Meet Discord Bot & Unified Web/Native Application)  
**Authoritative Date:** 2026-11-22  
**Role:** Principal Product Designer, Senior Flutter Engineer  

---

## 1. Executive UX Audit of Existing Application

The legacy web dashboard (`src/dashboard/public/`) and beta shell wrappers suffered from significant usability problems, visual inconsistencies, and responsive layout flaws.

### 1.1 Key UX Deficiencies Identified

| UX Area | Legacy Implementation Flaw | User Impact | Modern Redesign Remedy |
|---|---|---|---|
| **Layout Adaptability** | Stretched single-column cards on desktop 1080p/1440p displays; cluttered multi-level card wrapping. | Wasted 60%+ of desktop screen real estate; visually exhausting scrolling. | Adaptive Master-Detail and Multi-Column Grid layouts on wide screens. |
| **Mobile Ergonomics** | Desktop table views and cramped buttons rendered inside mobile webview without touch-target padding. | Mis-clicks on mobile; difficult one-handed thumb navigation. | Native Bottom Navigation Bar, 48dp minimum touch targets, Bottom Sheets for actions. |
| **Information Hierarchy** | Important stats (IGN, Sect, Inner Ways, Event Time) buried beneath dense borders and plain text. | High cognitive friction; difficult to glance at key character data. | Visual Badges, martial arts element icons, elevated stat cards, distinct typography weights. |
| **Loading & Empty States** | Generic spinning wheels or blank grey boxes with "Loading..." text; sudden layout jumps. | High perceived latency and layout shift (CLS). | Skeleton shimmer loaders, branded illustrations, informative empty states with action triggers. |
| **Error Feedback** | Native browser alert popups or raw red error text beneath forms. | Disjointed user experience; unhelpful error recovery. | In-app animated toast notifications, inline input validation, explicit retry actions. |
| **Forms & Input** | Unformatted text fields without auto-complete or input filtering (e.g. vacation dates, IGN). | Validation rejections upon submit; frustrating user edits. | Dropdown pickers, formatted date selectors, live input preview chips. |

---

## 2. The New Design System ("Wuxia Refined")

The visual language draws inspiration from *Where Winds Meet*—ancient Chinese martial arts aesthetics infused with sleek, modern dark-mode ergonomics.

### 2.1 Color Token System

```css

--bg-canvas:       #0B0E14;
--bg-surface:      #151922;
--bg-card:         #1E2330;
--bg-card-hover:   #272E3F;
--border-subtle:   #2A3245;
--border-focus:    #F59E0B;


--brand-gold:      #F59E0B;
--brand-amber:     #D97706;
--accent-jade:     #10B981;
--accent-crimson:  #EF4444;
--accent-azure:    #3B82F6;
--accent-violet:   #8B5CF6;


--text-primary:    #F9FAFB;
--text-secondary:  #9CA3AF;
--text-muted:      #6B7280;
--text-gold:       #FBBF24;
```

### 2.2 Typography Scale (Inter & Outfit)

- **Display Headline:** Outfit Bold, 28pt (Tracking: -0.5px) — Screen Titles (e.g., "Wanderer Nameplate")
- **Section Heading:** Outfit SemiBold, 20pt — Section Dividers (e.g., "Martial Arts Inner Ways")
- **Card Title:** Inter SemiBold, 16pt — Event titles, wiki page names
- **Body Regular:** Inter Regular, 14pt (Line height: 1.5) — Primary readable copy
- **Body Small:** Inter Regular, 12pt — Timestamps, badges, secondary details
- **Numeric / Monospace:** JetBrains Mono Medium, 13pt — Discord IDs, event countdowns, stats

### 2.3 Spacing & Elevation Tokens
- **Micro Spacing:** 4dp (icon-to-text), 8dp (internal chip padding)
- **Standard Padding:** 16dp (card internal padding, mobile screen margins)
- **Macro Spacing:** 24dp – 32dp (desktop section gaps, grid gutters)
- **Elevation Shadows:** Subtle dark ambient shadows (`BoxShadow(color: Color(0x33000000), blurRadius: 12, offset: Offset(0, 4))`) to give depth without glowing distractions.

---

## 3. Screen-by-Screen Redesign Specifications

### 3.1 Wanderer Nameplate (User Profile)
- **Top Hero Header:** Displays high-resolution avatar with a golden metallic ring, online status indicator, Discord username, and in-game name (IGN).
- **Sect & Status Pill:** Prominent badge showing Sect (e.g., *Wudang*, *Shaolin*, *Wanderer*) and vacation status (*Active* in jade green or *On Leave until Dec 05* in amber).
- **Weapons Arsenal:** Visual display of primary and secondary equipped weapons with stat bonuses.
- **Inner Ways Grid (4 Slots):** Interactive martial arts cards displaying the technique icon, element type (Fire, Water, Wind, Earth), and skill tooltip.
- **Quick Actions:** One-tap buttons for "Edit Profile", "Request Vacation", and "Link Partner/Disciple".

### 3.2 AI Assistant & Game Lore Chat
- **Message Bubbles:**
  - User messages: Align right, tinted card surface with golden border.
  - AI responses: Align left, deep slate surface with bot avatar.
- **Model Badge:** Displays active serving model (e.g. `llama-3.1-8b-instant`, `qwen/qwen3-32b`) and token response latency in real-time.
- **Streaming Cursor:** Smooth fading cursor during live token generation.
- **Quick Prompts Carousel:** Suggestion chips (e.g. "Best weapon for solo PvE", "Inner Ways guide for boss fights", "Guild War schedule").

### 3.3 Where Winds Meet Game Wiki
- **Category Navigation Rail:** Fast switching between *Combat Mechanics*, *Inner Ways*, *Weapons*, *Quests*, and *Boss Guides*.
- **Article Reader:**
  - Rich markdown rendering with syntax-highlighted code blocks, warning/tip callout boxes, and responsive data tables.
  - Table of Contents sidebar on desktop; floating bottom sheet on mobile.
  - Version history timeline showing who edited what and visual difference highlights.
  - Interactive comment section with emoji reactions.

### 3.4 Guild Events & Tournament Management
- **Event Cards:**
  - Displays countdown timer (e.g., "Starts in 2h 15m"), event category badge, host username, and participant headcount.
  - Interactive role breakdown bar: Tank (Blue), Healer (Green), DPS (Red), and Substitutes (Purple).
  - One-tap "Sign Up" button with role selector bottom sheet.
- **Tournament Bracket View (Desktop):**
  - Interactive zoomable tournament tree for 3v3 guild matches, showing matchup status, scores, and winner progression.

### 3.5 Community Discord Text Chat Mirror
- **Server & Channel Sidebar:** Discord server icon column + text channel list with unread indicator badges.
- **Message List:** Chronological message list with author role color tints, avatars, markdown parsing, and timestamp groupings.
- **Composer:** Rich text input with emoji picker, attachment preview, and send button.

---

## 4. Mobile vs. Desktop Responsive Ergonomics

```
+-----------------------------------------------------------------------------------------+
|                               RESPONSIVE BREAKPOINT STRATEGY                            |
+-----------------------------------------------------------------------------------------+
|  COMPACT (< 600dp - Phone)    |  MEDIUM (600-1024dp - Tablet)  |  EXPANDED (> 1024dp - Desktop)|
|  - Bottom Navigation Bar      |  - Collapsed Navigation Rail   |  - Extended Sidebar (240px)   |
|  - Full-screen Single Column  |  - Two-Column Adaptive Layout  |  - Multi-Column Grid Layout   |
|  - Bottom Sheets for Menus    |  - Split Views                 |  - Modals & Context Menus     |
|  - Thumb-Zone Controls        |  - Touch + Mouse Friendly      |  - Keyboard Shortcuts (Ctrl+K)|
+-----------------------------------------------------------------------------------------+
```
