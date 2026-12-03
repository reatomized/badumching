# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Sarah, the author, plus a few friends and teammates she has shared it with (confirmed 2026-09-13). Design-literate people planning their own week. Used all day: the week gets planned on a laptop in the morning, then glanced at and ticked off on a phone through the day, in whatever light the day brings.

## Product Purpose

badumching is a weekly planner. The week is the page: five weekday cards, a weekend card and a notes card, plus an intention line under the title. Items are to-dos, events pulled from a calendar, and free text; what is left unfinished rolls over to the next Monday and lands in Notes for triage. Around the week sit pages (documents, journals, kanban boards, gantt timelines, social schedules), goals that items can link to, a weekly review, a weekly archive, an assistant (voice and text) that acts on the planner, and cloud sync. Success is a week you can see at a glance and trust to be current.

## Positioning

The week, not the task list or the calendar, is the unit. Nothing lands on the week automatically: goals, routines and rollovers propose, the person places. The planner is agent-ready by design: every action the person can take is also a WebMCP tool on the page (src/webmcp.ts), so an assistant edits the same document the person does.

## Operating Context

Monday rollover, the weekend "start next week" head start, the weekly review, calendar import of meetings, and the in-app assistant are rituals of use. Runs in the browser on laptop and phone; a sync backend (Supabase) keeps devices together. Keyboard first on the laptop (command palette, slash menus, drag and drop), touch on the phone.

## Capabilities and Constraints

- Two looks coexist and are switched in Settings › Appearance: "Clean" (the current warm paper design) and "Modern" (in progress). The switch replaced a Sans/Serif body-font toggle. Light, auto and dark themes and a set of accent colours (plus a custom hex) apply under either look.
- Latitude for Modern (confirmed 2026-09-13): it may rethink the week layout, not only type, colour and surfaces. Every item, day, and control must remain reachable; the data model and pages do not change.
- Phone width matters as much as the laptop; the week header already collapses on phones.
- Terminology: week, day card, item, intention, notes, icebox, rollover, goal, page, board, gantt, social, journal, review, archive.
- Fonts load from Google Fonts; no self-hosted faces yet.

## Brand Commitments

- Name: badumching. Mark: the "rimshot", three rounded diamonds rising on a shallow diagonal, the last with a four-point burst cut out, drawn in the accent colour (src/components/Sidebar.tsx). Both stay under any look.
- Clean stays the default look and is not to be diluted by Modern.
- What would make a polished result feel wrong (confirmed 2026-09-13): looking like every other productivity app, sleek but interchangeable.

## Evidence on Hand

- The running app and its source (src/), the design canvases for earlier decisions, the bundled default cover photo (public/covers/week.jpg).
- No testimonials, customer names, metrics or pricing exist; none may be invented.

## Product Principles

- The week is the page; everything else serves it.
- Nothing lands on the week by itself; the person places it.
- Legible before dense: the phone glance has to work.
- A look can restage the week, but it can never hide an item, a day or a control.
- The person and the assistant edit the same document.
