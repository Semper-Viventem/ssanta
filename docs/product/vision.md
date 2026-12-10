# Product Vision

## 1. Motivation

Organizing a Secret Santa gift exchange for a family gathering, a circle of friends, or a workplace team should feel effortless and fun — yet in practice it frequently breaks down in predictable ways:

1. **Ad-heavy, tracker-laden commercial sites:** Many existing Secret Santa websites are overloaded with ads, third-party behavioral trackers, affiliate shopping upsells, and email-harvesting funnels that treat private holiday exchanges as marketing lead generation.
2. **Fragile manual draws:** Drawing names from a hat breaks down for remote groups, while spreadsheet-based organizers have to juggle manual assignments and risk exposing pairings unintentionally.
3. **Real-world constraints get ignored:** Spouses, partners, roommates, or direct managers often shouldn't draw one another. Handling exclusions manually leads to tedious re-draws and accidental rule violations.
4. **Gift guesswork & English-only friction:** People belong to multiple exchanges with completely different budgets and norms (e.g., a $25 office exchange vs. a $75 family holiday). Without per-group wishlists, anonymous Q&A, and multi-language mobile-friendly UX, participants either guess blindly or struggle with clunky tools.

## 2. Vision Statement

**Secret Santa (`ssanta`)** is a **privacy-first, open-source, ad-free, and tracking-free** multi-language web platform for organizing classic Secret Santa gift exchanges across families, friend groups, and workplace teams.

From creating a group and sharing an invite link to managing exclusions, running randomized draws, curating per-group wishlists, and chatting anonymously with a giftee, `ssanta` delivers a clean, trustworthy experience across **desktop and mobile web browsers** — without ads, third-party trackers, affiliate feeds, or commercial clutter.

*(Note: `ssanta` / "Secret Santa" is the working name; the final brand name and custom GoDaddy domain will be attached at production launch.)*

## 3. Core Design Principles

1. **Privacy-First, Open-Source, Ad-Free & Tracking-Free:** `ssanta` is open-source software built strictly for its users — never monetized through ads, behavioral analytics, tracking pixels, affiliate shopping upsells, or selling participant emails and wishlists. All groups are private by default, and standard assignment secrecy (enforcing server-side access control so participants only see their assigned giftee and keeping the admin's full match list hidden behind an opt-in confirmation dialog) works reliably out of the box.
2. **Effortless, Friction-Light Organizing:** Creating a group, setting budget and date rules, inviting members via a single shareable link, configuring exclusions, and drawing names should take minutes and feel intuitive on both phone and desktop browsers.
3. **Privacy-Respecting, Context-Aware Wishlists:** Gift ideas belong to the exchange they were written for. Per-group wishlists let each person tailor requests to each group's budget and vibe, and choose whether their list is visible to the whole group or strictly to their assigned Secret Santa.
4. **Safe Anonymous Communication:** Buying a thoughtful gift often takes one quick question ("What's your sweater size?", "Any nut allergies?"). Anonymous Q&A lets a Secret Santa and giftee talk freely while keeping the two roles ("Messaging your Giftee" vs. "Replying to your Secret Santa") unmistakably separate so identity never leaks.
5. **International & Accessible by Design:** Families and distributed teams span borders and languages. Every UI label, validation message, and email notification is localized through first-class internationalization (i18n) from day one.

## 4. Target Personas

- **Group Organizer (Participating Admin — Primary):** Sets up the Secret Santa group for their family, friends, or office team, shares the invite link, configures partner/pair exclusions, triggers the draw, and participates in the exchange themselves without having to view the full match list.
- **Non-Participating Organizer (Coordinator Admin):** An HR coordinator, team lead, or family host who sets up the group, manages exclusions, oversees the draw, and can inspect assignments if troubleshooting is required, while opting out of giving or receiving a gift.
- **Participating Member:** Joins via a shared invite link, signs in quickly with Google or Email/Password, builds a tailored wishlist with their preferred privacy setting, discovers their assigned giftee, and optionally exchanges anonymous Q&A messages with their giftee or their Secret Santa.

---

**Related Documentation:**
- [Core Product Requirements](requirements.md)
- [Product & Engineering Roadmap](roadmap.md)
- [Architecture Overview](../architecture/overview.md)
