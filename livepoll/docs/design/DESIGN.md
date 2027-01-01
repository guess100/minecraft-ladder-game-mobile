# LivePoll — final design spec ("잉크 라인")

This is the implementation spec for the rebuild. The golden mocks in this folder are the reference for every
question of spacing, size and colour that this text leaves open: when text and mock disagree, the mock wins and
the text gets fixed.

- Tokens: `css/tokens.css`, shipped as `public/css/tokens.css` (values unchanged; the 나이트 chrome block also covers `.st-chrome`).
- Component CSS the mocks are drawn with: `css/mock.css` (section comments say which production file each part belongs in).
- Fonts, sliced and ready: `fonts/` (copy to `public/fonts/`, delete the 92 Pretendard slices).
- Mocks: `s1…s13.html` (stage), `p1…p12.html` (phone), `t1…t6.html` (studio); shots in `shots/`, contact sheets in `sheets/`.
- Render: `node tools/build.js && node tools/render.js && python3 tools/sheet.py` (see §12).

---

## 0. What was decided, and why

| Question | Decision | Reason |
|---|---|---|
| Shape language | **Sticker base, calmed** ("잉크 라인"). Flat colour everywhere; one thin ink keyline on data marks and on the selected / primary control; the hard "lift" shadow only on things you press with a thumb or that stand on the stage floor. Scenes, characters, text, cards that are only read: bare. | Two judges picked the sticker stage (most legible at the back of the room, survives a washed-out projector, one utility class). The owner-proxy judge picked flat because black outlines on *people and controls* read as a comic. Both are right, so the keyline stays on data and leaves people and quiet controls: avatars lose their rings, the word cloud is bare type, unselected options and reaction buttons get a warm 1.5px outline instead of ink + shadow. |
| Phone | Flat prototype's scenes (character as the top field, speech bubble), sticker's controls with real edges. | All three judges named the flat phone scenes the best thing in either prototype. |
| Type | **LINE Seed KR, Regular 400 + Bold 700**, one family on every surface. | Unanimous. Round and friendly, clearly not Pretendard, calm for an hour, clean proportional numerals, all 11,172 syllables, 144 KB on the join screen (Pretendard today: 209 KB). |
| Weight | Bold only for question, numerals, buttons, selected option, selected tab, headings. Labels, captions, meta, body: Regular. | Both prototypes mapped the middle weight to Bold (97% of stage text). Measured now: 44% of stage text nodes, 26–46% in the studio. |
| Option labels on the stage | **Regular** (judges disagreed: type judge wanted Bold, owner judge Regular). | Rendered both. Regular ink at 4.3u (35px at 810p) next to a Bold numeral and a Bold value gives a label → value hierarchy; all-Bold rows repeat the "everything shouts" complaint. Legibility holds in the 1024×768 render. |
| Palette order | cyan, yellow, coral, violet, lime, orange, mint, sky. | Orange leaves slot 1, so a selected first option never looks like the 보내기 button; the order is the colour-blind-safe one computed by the system judge. |
| Default theme | 종이. 컬러 룸 and 나이트 are opt-in. | Unanimous. |
| Rejected | Ssurround / Paperlogy / Jalnan as display face (variety-show caption, fixed-width digits, too heavy); flat's deep bar palette (muddy ochre and burnt orange); sticker's pill word cloud and ringed avatars (sticker sheet); saturated collecting block; tangerine as focus ring (2.2:1). | |

---

## 1. Principles (each one is a test)

1. **One glance, one message.** On every stage slide the question and the leading number can be read in a 25% downscale of a 1440×810 screenshot. Test: downscale, read.
2. **Ink keyline = data or decision.** An element has an ink keyline only if it is a data mark (bar, tile, marker, count chip, QR card, podium block) or the selected / primary control. Nothing that is only read has one. Test: list every `border-color: var(--key-c)`; each must be one of those.
3. **One primary per view.** Exactly one `.btn.primary` is visible per screen (none on the stage). Test: `document.querySelectorAll('.btn.primary').length === 1`.
4. **Option *i* is colour *i* everywhere.** Phone row marker, stage bar, quiz tile, reveal, report bar use `--c{i}` for option *i* in every theme. Test: compare computed background of option 2 on `/j`, `/present`, `/results`.
5. **Characters are people, never decoration.** A character appears only as (a) a participant, (b) the host asking/waiting, (c) the viewer's own avatar reacting. Hero moments use the free-standing face ≥ 160px on phone / ≥ 17u on stage.
6. **Two weights, few sizes.** Only 400 and 700; stage ≤ 7 sizes, phone 6, studio 6; nothing below 12px (phone/studio) or `max(2.4u, 2.2vh)` (stage). Test: census script in §12.
7. **Calm first.** Saturated fill (primary or `--c*`) covers ≤ 35% of any screen, except phone quiz tiles. Neutral paper is the default surface; colour is earned by data.

---

## 2. Tokens

All values are in `css/tokens.css`. Summary:

### 2.1 Chrome (studio + phone)
| Token | Value | Use | Contrast |
|---|---|---|---|
| `--ink` | `#2b2d3a` | all text, icons, keyline | 12.6:1 on paper |
| `--paper` / `--card` / `--sunken` / `--bench` | `#faf5ea` / `#fffdf8` / `#f1e9d9` / `#ebe2d1` | page / raised surface and control fill / wells / editor workbench | |
| `--line` | `#e4d9c4` | hairlines (decorative only, never the only edge of a control) | |
| `--outline` | `#8f826a` | edge of a quiet control, 1.5px | 3.5:1 on paper, 3.7:1 on card |
| `--text-2` / `--text-3` | `#575661` / `#6d686e` | secondary text / captions, placeholders | 6.6:1 / 5.0:1 |
| `--primary` (+hover, press, soft) | `#ff8a3d` `#f57a28` `#d9661a` `#ffe7d1` | the one action; label is `--on-fill` | 5.8:1 |
| `--good` `--good-text` `--good-soft` `--good-fill` | `#1e9e5a` `#146c3d` `#d5f0df` `#6fd39b` | correct, saved, live | text on soft 5.4:1 |
| `--bad` `--bad-text` `--bad-soft` | `#e5484d` `#b3262c` `#fde0dc` | wrong, destructive, error | text on soft 5.2:1 |
| `--gold` `--gold-soft` | `#ffcf3f` `#ffeeb8` | score, 1st place, stars | |
| `--on-fill` / `--fill-paper` | `#2b2d3a` / `#fffdf8` | text on any colour fill / the light badge on a colour fill. **Never change with theme.** | ≥ 5:1 on every `--c*` |

### 2.2 Option palette
| i | `--c{i}` light fill | `--c{i}-soft` | `--c{i}-text` (on paper) | 나이트 `--c{i}` |
|---|---|---|---|---|
| 1 cyan | `#58c9e8` | `#caecf3` | `#0b7d9e` 4.4:1 | `#58c9e8` |
| 2 yellow | `#ffd84d` | `#fff1c1` | `#9a6c00` 4.3:1 | `#ffd866` |
| 3 coral | `#ff6f5e` | `#ffd0c7` | `#d63d2b` 4.2:1 | `#ff8f7a` |
| 4 violet | `#b79cff` | `#e8defa` | `#7350d8` 5.0:1 | `#b79cff` |
| 5 lime | `#b7e06a` | `#e8f4cb` | `#4c8410` 4.2:1 | `#b7e06a` |
| 6 orange | `#ff9d42` | `#ffdebe` | `#d05a08` 3.8:1 | `#ffa94d` |
| 7 mint | `#5fd6b0` | `#ccf1e1` | `#0a8566` 4.2:1 | `#5fd6b0` |
| 8 sky | `#6db6ff` | `#d0e6fa` | `#2b78d8` 4.0:1 | `#7ab8ff` |

Rules: a light fill `--c*` always carries a keyline (it is 1.3–2.5:1 on paper without one). Only `--on-fill` text may sit on a fill.
`--c*-text` is for data-coloured **type ≥ 24px bold and strokes ≥ 2px** only (word cloud, line charts, report words). More than 8 options: colours repeat from 1 and the number on the mark tells them apart.

### 2.3 Shape, spacing, motion
- `--key: 2px` (ink keyline), `--edge: 1.5px` (warm outline, colour `--outline`), `--lift: 3px` (`box-shadow: 0 3px 0 var(--key-c)`).
- Radii `--r-8 / 12 / 16 / 20 / 28 / pill`. Spacing `--sp-1…12` = 4 8 12 16 20 24 32 40 48.
- Control heights `--h-sm 32 / --h-md 40 / --h-lg 48 / --h-xl 56`.
- Focus ring `--ring`: 3px ink ring with a 2px paper gap. Popover shadow `--shadow-pop`. No other shadow exists. No blur anywhere.
- Motion: `--t-press 80ms`, `--t-fast 160ms`, `--t-base 260ms`, `--t-data 600ms`, `--t-scene 900ms`; `--ease-out`, `--ease-spring`, `--ease-in`, `--ease-linear`.

### 2.4 Stage tokens (scope `.stage`)
`--u = min(1vh, .5625vw)` (1% of the height of the 16:9 box that fits). Type: `--st-mega 15.6u`, `--st-xl 12u`, `--st-q 8u` (tiers `--st-q-m 6.4u`, `--st-q-l 5.2u`),
`--st-h 5.8u`, `--st-label max(4.3u, 3.4vh)`, `--st-body max(3.2u, 2.8vh)`, `--st-small max(2.4u, 2.2vh)`.
Keyline `--st-key-w` 2px (3px when the window is ≥ 1700×950), lift `--st-lift` 3px (4px large, 2px small) — **whole pixels set by media query, never `calc(u * x)`**.
Theme colours: `--st-bg --st-ink --st-ink-2 --st-card --st-sunken --st-line --st-key --st-on-fill --st-primary --st-join --st-join-ink --st-good --st-bad --st-gold --st-silver --st-bronze --st-t1…8`.

---

## 3. Type rules

1. Family: `font-family: var(--font-text)` on `body`; `.disp` uses `var(--font-display)` (same family today; kept separate so a stage-only display face is a one-line change).
2. Weights: `400` and `700` only. There is no 500/600/800 anywhere; `font-weight: 600` in old CSS becomes 400 unless the element is in the Bold list below.
3. **Bold list** (everything else is Regular): stage question, every numeral that is data (count, percent is *Regular*, score, countdown, rank, code), bar/tile number, quiz tile label, podium winner name; phone question, scene heading, button label, selected option label, option number, stat value, chip with status; studio page title, card title, button label, selected tab/segment, field *value* emphasis (`<b>` in a sentence), KPI numeral.
4. No Bold below 15px on the phone or 14px in the studio, except a button label and a number badge.
5. Tracking: `-0.015em` only on `.disp` text ≥ 40px (stage). `0` everywhere else. 나이트: `.disp` tracking `0`, other bold text `+0.01em`.
6. Line height: display 1.28 (two-line questions), text 1.5, numerals and single-line labels 1–1.2.
7. Korean wrapping: `word-break: keep-all; overflow-wrap: anywhere; text-wrap: pretty` on `body`; `text-wrap: balance` on `.disp` and headings. Never justify.
8. Stage question tiers by character count (spaces included): ≤ 20 → `--st-q`, 21–36 → `--st-q-m`, > 36 → `--st-q-l`; max 3 lines, then `-webkit-line-clamp: 3`. Phone: `--ph-5` (25px), > 40 characters `--ph-4` (21px).
9. **Numbers.** LINE Seed has proportional digits and no `tnum`; `font-variant-numeric: tabular-nums` does nothing. Therefore:
   - A live number sits in a `.numbox` with a fixed `min-width` (digits × 0.67em) and `text-align: right` (or centre in a disc); neighbours never move.
   - Unit and particle never sit inline after a live hero number. Use the **lockup**: big numeral, then two small lines beside it (`명이` / `답했어요`). This also removes the "11명 이 맞혔어요" spacing error.
   - While a number is rolling, wrap each digit in `<span class="dg">` (0.67em slot, centred) and add `.is-rolling` to the parent; remove both when it settles.
   - Static numbers and the join code use natural digit widths. Join code is written `751 259` (one thin space group), `letter-spacing: .01–.03em`.
10. Inputs are ≥ 16px (`--ph-3` 17px on phone, `--sd-4` 16px for sign-in, 14px only for studio selects that are not text fields).
11. Font loading: phone and studio `font-display: swap` (as shipped in `fonts/lineseed.css`). The stage preloads during the lobby: `for (const w of [400, 700]) document.fonts.load(w + ' 1em "LINE Seed KR"', allKnownSlideText)` and adds `.fonts-ready` before the first question; new typed words may swap, which is acceptable for Regular small text only.

Sizes in use — phone: 13 / 15 / 17 / 21 / 25 / 44. Studio: 12 / 13 / 14 / 16 / 20 / 28 (+40 on the sign-in hero). Stage: 2.4u / 3.2u / 4.3u / 5.8u / 8u (6.4, 5.2) / 12u / 15.6u.

---

## 4. Components

CSS below is copied from `css/mock.css`; class names in brackets are the production hooks from `HOOKS.md` that must keep working.

### 4.1 Button `.btn`
```css
.btn { display:inline-flex; align-items:center; justify-content:center; gap:8px; height:var(--h-lg); padding:0 20px;
  border-radius:var(--r-12); font-size:15px; font-weight:700; color:var(--ink); background:var(--card);
  border:var(--edge) solid var(--ink); white-space:nowrap;
  transition:transform var(--t-press), box-shadow var(--t-press), background var(--t-fast); }
.btn.primary { background:var(--primary); color:var(--on-fill); border:var(--key) solid var(--key-c); box-shadow:var(--shadow-key); }
.btn.primary:hover { background:var(--primary-hover); }
.btn.primary:active { transform:translateY(var(--lift)); box-shadow:none; background:var(--primary-press); }
.btn.quiet { border-color:transparent; background:none; font-weight:400; color:var(--text-2); padding:0 10px; }
.btn.quiet:hover { background:var(--sunken); color:var(--ink); }
.btn.danger { background:var(--bad-soft); color:var(--bad-text); border-color:var(--bad-text); }
.btn[disabled] { background:var(--sunken); color:var(--text-3); border:var(--edge) solid var(--outline); box-shadow:none; }
.btn:focus-visible { outline:none; box-shadow:var(--ring); }           /* primary: var(--shadow-key), var(--ring) */
```
| Variant | Fill | Edge | Lift | Label | Where |
|---|---|---|---|---|---|
| `primary` | tangerine | 2px ink | yes | Bold ink | one per view |
| default (secondary) | card | 1.5px ink | no | Bold ink | 발표 시작 on a deck card, 슬라이드 추가, 이전 |
| `quiet` | none | none | no | Regular text-2 | toolbars, 취소, 편집 |
| `danger` | bad-soft | 1.5px bad-text | no | Bold bad-text | 삭제 confirm only |

Sizes: `sm` 32px / 13px / r8 (studio rows) · default 40px (studio) / 48px (phone inline) · `lg` 56px / 17px / r16 / full width (phone footer) · remote 다음 72px / 21px / r20.
Icon-only: `.iconbtn` 44×44 (phone) / 40×40 (studio), no border, `:hover` sunken fill, `aria-label` required.

### 4.2 Input `.input`, field label
```css
.field > span { display:block; font-size:13px; color:var(--text-2); margin-bottom:6px; }
.input { height:var(--h-xl); border-radius:var(--r-16); border:var(--edge) solid var(--outline); background:var(--card);
  font-size:17px; color:var(--ink); padding:0 16px; }
.input:focus, .input.focus { border-color:var(--ink); box-shadow:0 0 0 1px var(--ink); outline:none; }   /* reads as a 2.5px ink edge */
.input::placeholder { color:var(--text-3); }
.input[aria-invalid="true"] { border-color:var(--bad-text); box-shadow:0 0 0 1px var(--bad-text); }
```
Studio inputs: 40px, r10–12, 14px (sign-in 48px / 16px). Error text: 13px `--bad-text` under the field, never a red fill. Caret colour `--primary-press`.

### 4.3 Switch `.switch`
```css
.sw { width:44px; height:26px; border-radius:99px; background:var(--card); border:var(--edge) solid var(--outline); position:relative; }
.sw::after { content:""; position:absolute; left:3px; top:3px; width:17px; height:17px; border-radius:50%; background:var(--outline);
  transition:left var(--t-fast) var(--ease-out), background var(--t-fast); }
.sw.on { background:var(--primary); border-color:var(--ink); }
.sw.on::after { left:21px; background:var(--ink); }
```
Row: title 14px Regular + helper 12px `--text-3` on the left, switch on the right, whole row is the click target (min 44px). Off state is an outlined white track with a grey knob (never a brown blob).

### 4.4 Segmented control `.seg`
```css
.seg { display:grid; grid-auto-flow:column; grid-auto-columns:1fr; padding:3px; border-radius:10px; background:var(--sunken); height:var(--h-md); }
.seg > * { display:grid; place-items:center; border-radius:8px; font-size:13px; color:var(--text-2); }
.seg > .on { background:var(--card); color:var(--ink); font-weight:700; box-shadow:0 0 0 var(--edge) var(--ink); }
```
Used for inspector tabs (내용 | 모양 | 진행), timers, pace, report views. 2–4 segments; more than 4 becomes a select.

### 4.5 Option row (phone) `.opt`
```css
.opt { display:flex; align-items:center; gap:12px; min-height:60px; padding:10px 14px 10px 12px; border-radius:var(--r-16);
  background:var(--card); border:var(--edge) solid var(--outline); font-size:17px; line-height:1.3; }
.opt .n { width:36px; height:36px; border-radius:10px; background:var(--c); color:var(--on-fill); border:var(--edge) solid var(--key-c);
  display:grid; place-items:center; font-weight:700; }
.opt .chk { width:26px; height:26px; border-radius:50%; border:var(--edge) solid var(--outline); }   /* square r8 for multi-select */
.opt.on { background:var(--c); color:var(--on-fill); border-color:var(--key-c); box-shadow:0 0 0 1px var(--key-c); font-weight:700; }
.opt.on .n { background:var(--fill-paper); }
.opt.on .chk { background:var(--on-fill); border-color:var(--on-fill); color:var(--fill-paper); }   /* holds a 15px check, stroke 3.2 */
```
`style="--c:var(--c{i})"` per row. Gap 10px. Pressed (`:active`): `transform: translateY(1px)`. More than 5 options: min-height 52px, gap 8px, the list scrolls under a 16px fade above the footer. Width < 340px: question 21px.
Image options: same row with a 56px r12 thumbnail in place of `.n`, number overlaid bottom-left.

### 4.6 Quiz tile — stage `.tile`, phone `.ptile`
```css
.tile { display:flex; align-items:center; gap:3u; padding:0 3.6u; background:var(--c); color:var(--st-on-fill);
  border:var(--st-key-w) solid var(--st-key); box-shadow:0 var(--st-lift) 0 var(--st-key); border-radius:var(--st-r-tile); }
.tile .n { width:9u; height:9u; border-radius:var(--st-r-mark); background:var(--fill-paper); border:var(--st-key-w) solid var(--st-key);
  font-weight:700; font-size:var(--st-h); }
.tile .t { font-weight:700; font-size:var(--st-q); line-height:1.1; }
.tile.off { background:var(--st-sunken); color:var(--st-ink-2); box-shadow:none; border-color:transparent; transform:translateY(var(--st-lift)); }   /* wrong after reveal; label Regular */
.tile.hit { box-shadow:0 var(--st-lift) 0 var(--st-key), 0 0 0 1u var(--st-good); }                                                           /* right after reveal */
.ptile { display:flex; flex-direction:column; justify-content:space-between; padding:14px; border-radius:var(--r-20); background:var(--c);
  color:var(--on-fill); border:var(--key) solid var(--key-c); box-shadow:0 4px 0 var(--key-c); }   /* :active translateY(4px), shadow none */
```
Stage grid: 2 columns, gap 3.2u, max-height 52u; 2 options → 2×1, 3 → 3×1, 5–6 → 3×2 with label `--st-h`. Phone: 2 columns, gap 12px, tiles fill all remaining height; 5–6 options → 2×3.
Tile label longer than 12 characters steps down one size; two lines max.

### 4.7 Bar + value label (stage) `.bar`, `.val` [`.vz-row`, `.vz-row-val`]
```css
.bars { display:grid; grid-template-columns:max-content 1fr; column-gap:4.5u; max-height:calc(19u * var(--n)); }
.bars .lab { align-self:center; font-size:var(--st-label); max-width:52u; line-height:1.25; }           /* Regular; 2 lines max */
.bar { height:100%; max-height:12.5u; min-height:6u; min-width:10.5u;
  width:calc(10.5u + (100% - 52u) * var(--p));                                                            /* --p = count / max count */
  background:var(--c); border:var(--st-key-w) solid var(--st-key); box-shadow:0 var(--st-lift) 0 var(--st-key);
  border-radius:var(--st-r-mark); padding-left:2.2u; color:var(--st-on-fill); }
.bar .n { font-weight:700; font-size:var(--st-label); width:5.6u; text-align:center; }                   /* the option number lives in the bar */
.val b { font-size:var(--st-h); }                       /* "12명" Bold */
.val span { font-size:var(--st-label); color:var(--st-ink-2); }   /* "57%" Regular */
```
A bar with 0 answers is the 10.5u square stub in `--c` (it exists before the first vote). The value label rides 2.4u after the bar end, format `{n}명 {p}%` (no middle dot; weight and colour separate them). Quiz after reveal: right bar keeps colour and gets the `정답` badge; others `--st-sunken` fill, no lift.
Row count rules: ≤ 5 rows as drawn; 6–8 rows: bar max-height 9u, label `--st-body`, value numeral `--st-label`; ≥ 9 rows: two columns of rows, or values in a right-aligned column.

### 4.8 Chip `.chip`
36px high, pill, `--card` fill, 1.5px `--outline`, 15px Regular. Status variants (no border, Bold): `.good` (good-soft / good-text), `.bad` (bad-soft / bad-text), `.ink` (ink / paper). Stage count chip `.votes`: 7u high, `--c1` fill, keyline, Bold (공감 수). `.live` badge: 22px, good-soft, 6px green dot, 12px Bold.

### 4.9 Card
- Read-only card (`.recap`, `.note`, report rows): `--card` fill, 1px `--line` or none, r16, **no keyline, no shadow**.
- Object card (deck cover, slide canvas, featured question, modal): `--card`, keyline (1.5px in studio lists, 2px for the canvas / modal / stage), r16–20; lift only for modal and stage `.qfeat`.
- Never nest cards. Sections on a page are separated by space and a hairline, not by boxes.

### 4.10 Avatar
```css
.ava  { border-radius:50%; overflow:hidden; }    /* face on a flat disc of its own background colour. No ring. */
.face { }                                         /* free-standing: the SVG without its background rect */
```
`Avatars.markup(code, { bare: true })` must return the SVG without `<rect width="100" height="100" …>`; `Avatars.bg(code)` returns the disc colour (used as the phone scene field).
Sizes — stage: lobby 12.4u (newest 13.8u with a keyline ring and a tangerine name pill), stacks 6–6.4u, leaderboard 8u (leader 11u), host 22u, title slide 38u, podium 29 / 19 / 17u. Phone: header 32px, crowd 32px overlapping −8px, scene hero 164–228px. Studio: 32px.
Overlapping stacks separate with `box-shadow: 0 0 0 2px <surface>`. The only avatars with an ink ring are "the one being pointed at" (newest arrival, leaderboard leader).

### 4.11 Toolbar
- Studio top bar: 60px, `--paper`, 1px `--line` bottom, logo 32px + word 20px Bold, nav items 40px (selected: sunken fill, Bold), right side quiet buttons; exactly one primary at the far right when the view has one.
- Stage presenter bar [`.st-tools`, `.tool`]: hidden by default; appears only on pointer move in the bottom 15% of the window (never on key press), fades after 2.5s idle together with the cursor. `--ink` fill, paper icons, r16, 48px tools, no keyline. It is outside the audience composition: nothing else moves when it shows.
- Phone header `.p-head`: 56px (48px in keyboard mode): avatar 32 + name 15px Regular on the left, Q&A icon button 44px on the right with an 9px tangerine dot when the presenter has answered.

### 4.12 Modal `.modal` [`.modal`, `.modal-foot`]
```css
.scrim { position:fixed; inset:0; background:var(--scrim); display:grid; place-items:center; }
.modal { width:560px; max-width:calc(100vw - 32px); background:var(--card); border:var(--key) solid var(--ink);
  border-radius:var(--r-20); box-shadow:0 6px 0 var(--ink); overflow:hidden; }
.modal-head { padding:18px 16px 6px 24px; }  .modal-head h2 { font-size:20px; }
.modal-body { padding:8px 24px 20px; display:flex; flex-direction:column; gap:20px; max-height:70vh; overflow:auto; }
.modal-foot { display:flex; justify-content:flex-end; gap:8px; padding:14px 24px; border-top:1px solid var(--line); background:var(--paper); }
```
Footer: quiet 취소 left of the single primary. Confirm dialogs: 400px wide, one sentence + one consequence line, destructive action uses `.btn.danger` and is not the default focus. Enter/leave: scrim fade `--t-fast`; modal `translateY(12px) scale(.98)` → none, `--t-base --ease-out`.

### 4.13 Bottom sheet `.sheet` (phone: Q&A, profile edit, remote tools)
```css
.sheet { position:fixed; left:0; right:0; bottom:0; max-height:86vh; background:var(--card); border-top:var(--key) solid var(--key-c);
  border-radius:var(--r-28) var(--r-28) 0 0; padding:8px 16px calc(16px + env(safe-area-inset-bottom)); display:flex; flex-direction:column; }
.sheet::before { content:""; width:40px; height:4px; border-radius:99px; background:var(--line); margin:0 auto 12px; }
.sheet h2 { font-size:21px; }
```
Scrim as modal. Slides up `--t-base --ease-out`; drag down > 80px or scrim tap closes. Its text field sits at the bottom with the send button in the same row (same pattern as keyboard mode). Q&A list rows [`.q-item`, `.upv`]: text 15px, upvote chip 44px high on the right (outlined; filled `--c1` with keyline once pressed).

### 4.14 Toast `.toast`
```css
.toast { position:fixed; left:50%; bottom:28px; transform:translateX(-50%); height:48px; padding:0 18px 0 14px; display:flex; align-items:center; gap:10px;
  border-radius:var(--r-12); background:var(--ink); color:var(--paper); font-size:14px; box-shadow:var(--shadow-pop); }
.toast.bad { background:var(--bad-text); }
```
One at a time, 2.4s, enters `translateY(8px)` + fade `--t-base`. Phone: bottom = footer height + 12px, max-width `calc(100vw - 32px)`. Leading icon: check (`--good-fill`) or `!`.

### 4.15 Small parts
- **Speech bubble** (stage `.bubble`, phone `.p-bubble`): `--st-card` (종이: `--st-sunken`) fill, no keyline, stage r2.6u with a rotated-square tail; phone `16px 16px 16px 4px`, 15px Bold, max 8 characters.
- **Progress dots** (stage footer): 1.1u dots, current is a 3.2u pill in ink, done dots `--st-ink-2` at 55%.
- **Response meter**: 26u × 2u sunken track with ink fill + `24명 중 **21명** 응답`.
- **Number lockup** `.lock`: numeral `--st-mega` (or `.xl` → `--st-xl`) + two lines `--st-label` (first Regular, second Bold).
- **정답 badge**: `--st-good` fill, keyline, pill, check + 정답, rotated 3°, overlapping the tile's top-right corner.
- **Selection frame** (editor): 2px `--primary-press`, r10, label tab above its top-right corner (12px Bold white on `--primary-press`).
- **Empty / loading / 404**: free-standing character 160px + one heading (20–25px Bold) + one line + at most one button. Loading uses the host star with three pulsing dots, no spinner.

---

## 5. Stage (`/present`)

### 5.1 Grid and scale
- Canvas is the full window; all sizes in `u`. Padding `4.5u 8u 3.5u`. Works unchanged at 1920×1080, 1366×768, 1280×720; at 4:3 (1024×768) `u` is width-bound, the extra height goes to the chart area and the text floors (`max(…u, …vh)`) take over (`shots/robust/s*-1024x768.png`).
- Vertical order, always: **eyebrow** (4.6u: logo 4.2u, deck title · slide type, `--st-small` Regular) → **question** (`.s-q`, margin-top 1.2u, max-width `100% − 42u`) → **chart area** (flex 1, centred, padding 2.5u 0 1.5u) → **footer** (6u: progress left, meter or status sentence right, `--st-small`).
- **Join ticket**, every slide except lobby and closing: absolute top 4u / right 8u; hostname `--st-small` over code `--st-label` Bold, then a 13u QR card (keyline, r1.6u). It is for latecomers in the front half of the room; the lobby QR and the join overlay (key `I`: the lobby's left panel as a full-height sheet) are the reliable path.
- Nothing presenter-only is ever in this composition: no key names, no "Enter" hints, no toolbar unless summoned by the pointer.

### 5.2 Lobby (`s1`) [`.lobby`, `.lobby-code`]
- Left join panel 31% wide, `--st-join` (tangerine; white in 컬러 룸; card in 나이트): brand row, one instruction line, QR card 40u (keyline + lift), `또는 <host> 에서`, code 11.4u Bold.
- Right plaza on plain `--st-bg`: deck title (`--st-small`), headcount lockup (`24` + `명이 / 모였어요`), status line with a tangerine dot, then the crowd grid.
- Crowd density tiers: ≤ 12 people → 4 columns, avatars 16u, names `--st-body`; 13–30 → 6 columns, 12.4u, names `--st-small` Regular (as mocked); 31–60 → 10 columns, 8u, names only for the 6 newest; > 60 → 12 columns of 6.4u discs, no names, the newest 3 shown enlarged with names in a row above.
- Newest arrival: 13.8u with an ink ring and a tangerine keylined name pill; it holds that state until the next arrival.

### 5.3 Collecting state (`s2`) — first seconds of every interactive slide
- The chart is already there: option labels and 10.5u bar stubs in their colours; values appear only when > 0 (no grey "0명").
- Right 52u: speech bubble with the instruction for this type (`휴대폰에서 하나를 골라 주세요`), host character 22u, lockup `N` + `명이 / 답했어요`, tangerine track (40u), latest three responders + `방금 답했어요 · 24명 중 3명`.
- The host panel leaves (fade + 2u slide, `--t-base`) when the presenter reveals results or when responses ≥ 40% of participants, and bars rescale from "share of room" to "share of the leader".
- With "응답하는 동안 결과 숨기기" on: stubs stay stubs, only the lockup counts.

### 5.4 Chart compositions
| Type | Composition | Mock |
|---|---|---|
| 객관식 bars [`.vz-rows`] | §4.7 | `s3` |
| 객관식 columns [`.vz-cols`] | same mark rotated: columns 12u wide min, number at the foot inside the column, value above (`12명` Bold, `57%` under it Regular), labels under the baseline `--st-label`, max 6 columns, else bars | — |
| 도넛 [`.vz-donut`] | left: donut 56u, ring thickness 13u, slices `--c*` with a keyline-width stroke in `--st-key` (SVG marks get the keyline as a stroke and **no lift**), centre: lockup of the leader's percent; right: legend rows = marker (5.6u keylined square with the number) + label + value | — |
| 점 / dots | each answer is a 5.6u keylined disc in the option colour, rows per option, wrap at 12 | — |
| 워드클라우드 [`.vz-word`] | bare type. Size by count from 4.6u to 24u; top 8 distinct words take `--st-t{k}` Bold; the rest Regular `--st-ink-2`. Positions are stable: a word keeps its slot, only `font-size` animates. No pills, no rotation, no counts. | `s4` |
| 주관식 wall [`.vz-card`] | 3 columns of notes: `--st-card`, r2.4u, a 5u × 0.9u colour dash on top (cycling `--c*`), text `--st-label` Regular. Newest gets a keyline and a `방금` tab. Show the 9 newest; footer says how many in total. Spotlight [`.vz-spot-text`]: one note centred at `--st-q-m` Bold on a keylined card. | `s8` |
| 척도 [`.vz-avg`] | one row per statement: label (2 lines, 46u) · rail from 1 to N with tick lines · the bar mark from the left to the mean · `4.2` Bold `--st-h` + `/ 5점`. Axis numbers Bold under the ticks with the end words under 1 and N. | `s9` |
| 스파이더 [`.vz-spider`] | only for ≥ 5 statements when chosen: polygon stroke 2 key-widths `--st-t1`, fill `--c1` at 35%, axis labels `--st-body`, values at vertices Bold | — |
| 순위 / 점수 배분 | bars (§4.7) sorted by score, value = `1위`… or points | — |
| 2×2 [`.vz-grid-xy`] | square plot 56u on `--st-card` with keyline, mid-lines `--st-line`, items = 8u keylined discs with their number, legend right | — |
| 핀 [`.vz-pin-area`] | image with keyline r3u; pins = 4u coral discs with keyline (no lift) | — |
| 숫자 / 직접 입력 [`.vz-num-stats`] | hero lockup of the mean/median at `--st-mega`, then a row of three stat lockups (`.xl`) | — |
| 퀴즈 문제 | timer row 14u (sunken track 3.2u, tangerine fill, **ink disc 13u with paper numerals** riding the fill end, total at the right), then tiles | `s5` |
| 퀴즈 정답 공개 | lockup `11` + `명이 / 맞혔어요`; tiles with `.hit` / `.off` and counts; winners strip (check + 맞힌 사람 + discs 6.4u, max 14 then `+N`) with the fastest on the right | `s6` |
| 순위표 [`.vz-brow`] | max-width 124u, centred. Leader row 14u: gold fill, keyline, lift, avatar 11u with ring, name Bold `--st-h`. Rows 2–5: 10.4u, bare, hairline above, rank Bold, disc 8u, name Regular, movement (↑ mint-text Bold / ↓ Regular), gained points, score Bold right-aligned. | `s10` |
| 시상대 [`.vz-podium`] | heading left, three blocks on the floor (38u wide; heights 31 / 21 / 14u; gold / `--st-silver` / `--st-bronze`; keyline + lift; rank numeral `--st-xl`), free-standing characters 29 / 19 / 17u above name + score, crown on the winner, confetti only in the empty sky, 4위·5위 in the footer at `--st-body` | `s7` |
| Q&A [`.vz-qrow`] | left: featured question card (keyline + lift, question `--st-q-m` Bold, 공감 chip); right: next three, each with an outlined count chip, `--st-label` Regular, hairlines | `s11` |
| 내용 / 제목 | title `--st-xl` (2 lines), lead `--st-label` text-2, up to 4 numbered points with colour markers; host character 38u on the right with a bubble; an image replaces the host (keyline, r3u, max 70u wide) | `s12` |
| 마무리 | centred: `함께해 주셔서 고마워요` `--st-xl`, one line, a row of 7 characters on a ground line (the viewer's top scorers and the host), three stat lockups; no join ticket; stays until the presenter closes the tab (never navigates away by itself) | `s13` |

Rule for anything not listed: it is built from the mark (`--c` fill + keyline), bare type and hairlines. When more than ~12 objects of one kind are on screen, drop the lift and keep keyline or hairline only.

---

## 6. Phone (`/j/:code`)

### 6.1 Anatomy
```
.phone (100dvh, column)
├─ .p-field            header block: rounded bottom 28px
│   ├─ .p-head         56px: me + Q&A icon            [.pl-me]
│   └─ question block  eyebrow 13px ("3 / 13 · 객관식") + question 25px Bold      [.pl-kicker]
│      or scene        free character on a floor ellipse + bubble (+ confetti)
├─ .p-body / .p-copy   the one task, scrolls if needed; padding 16px
└─ .p-foot | .react    ONE row                         [.pl-foot]
```
- Question screens: `.p-field` background is `--room` (종이: sunken; 컬러 룸: the slide type's room colour; 나이트: `#2a2838`).
- Scene screens: `.p-field.scene` background is the viewer's own character colour (or a status colour, see 6.4), height 36–50% of the screen.
- Side padding 16px (options) / 20px (text). Safe areas: add `env(safe-area-inset-*)` to header top and footer bottom.

### 6.2 Footer rule
- While answering: the footer is **one row with the submit button** (`.btn.primary.lg`, disabled until valid). Nothing else. Quiz tiles submit on tap and have no footer button (a 13px tip line instead).
- In waiting states: the footer is the reaction tray (`큰 화면에 반응 보내기` + five 52px outlined buttons) [`.rx-btn`].
- Q&A is the header icon (opens the bottom sheet) [`.qna-fab` keeps its class on that button].
- Audience pace: the footer row is `이전` (secondary, 84px) + `다음` (primary) [`.pace-go`].
- Nothing may cover an answer at 360×640 or 320×568 (`shots/robust/p3-*.png`).

### 6.3 Keyboard mode (`p7`)
When `visualViewport.height < 480` (or an input is focused on a touch device) add `.kb` to `.phone`:
header 48px, question 17px Bold clamped to 2 lines, eyebrow kept, body shows only what was already sent (chips), and the field + `보내기` sit in one row at the bottom of the visual viewport (`.sendrow`, 56px, gap 8px). Use `visualViewport` resize to set the height; never rely on `100vh`. Landscape (height < 420): the same `.kb` layout, options in two columns.

### 6.4 Scenes — one per moment
| Moment | Field colour | Character mood | Bubble | Body | Footer | Mock |
|---|---|---|---|---|---|---|
| 입장 | own colour | 1 (웃는 눈) | 반가워요! | 이 모습으로 들어갈까요? + name field (prefilled, focused) + privacy note; `다시 뽑기` chip overlapping the field edge | 입장하기 | `p1` |
| 대기 (lobby) | own colour, 50% | 1 | 들어왔어요! | 환영해요, {이름} 님 + crowd line | reactions | `p2` |
| 보냈어요 | own colour + confetti | 3 (반짝) | 보냈어요! | 잘 받았어요 + recap row + `응답 고치기` link | reactions | `p4` |
| 마감 | `--sunken` | 2 (윙크) | 여기까지! | `마감` ink chip, 응답이 마감됐어요, recap (or "이번에는 답을 보내지 못했어요") | reactions | `p9` |
| 정답 | `#bfe8cd` + confetti | 환호 (new; 1 until drawn) | 앗싸! | `정답 · {답}` chip, 맞혔어요!, gold score ticket `+942점` (keyline, −2°), stats 순위 / 점수 / 시간 | reactions | `p6` |
| 오답 | `#e6dfd0` | 아쉬움 (new; 0 + sweat drop until drawn) | 아깝다! | `내 답 · {답}` bad chip, 아쉬워요, 정답 recap with a green check marker, stats | reactions | `p10` |
| 최종 순위 | `#ffe9a8` + confetti | 3, crown if 1–3위, on a gold block with the rank | — | 최종 {n}위예요!, score ticket (card fill), stats | reactions | `p11` |
| 종료 | own colour, 36% | 1 | 고마워요! | 발표가 끝났어요, 5 stars (52px targets), optional one-line note | 별점 보내기 → `소중한 의견 고마워요` | `p12` |

New moods to add to `avatars.js`: 4 놀람 (round eyes, small "o" mouth), 5 아쉬움 (flat brows, wavy mouth, one sweat drop), 6 환호 (closed happy eyes, open mouth, two arm-sparks). Until then use the fallbacks in the table.

### 6.5 Question types on the phone
- 객관식 / 복수 선택: `.opts` (§4.5); multi-select uses square checks and the hint `여러 개 고를 수 있어요`.
- 퀴즈: `.p-field` also holds the timer row (track 10px + ink clock `12초`); tiles fill the rest (`p5`). The timer never scrolls: it is in the header block.
- 워드클라우드 / 주관식 / 직접 입력: text field pattern; before the keyboard opens the field is centred under the question with the submit button in the footer; with the keyboard, §6.3.
- 척도: one statement per row: label 17px + five 44px number buttons in a `.seg`-like track (selected: `--c{i}` fill + keyline), end words 13px under 1 and 5.
- 순위 (`p8`) [`.rank-opt`]: 60px rows, ink rank disc, label, ▲▼ 44px buttons and a grip; the dragged row gets a keyline, `--primary-soft` fill, `--shadow-pop`, −1.2° tilt.
- 점수 배분: row = label + `−` / value / `+` (44px), remaining points chip at the top of the body.
- 2×2 / 핀: the plot fills the width with a keyline; the viewer's point is a 28px keylined disc.

---

## 7. Studio

### 7.1 Page grid
- Top bar 60px. Content wrap `min(1176px, 100% − 48px)`, centred, top padding 40px. Section gap 44px; inside a section 12–24px.
- Background `--paper` everywhere; the only tinted area is the editor workbench (`--bench`). No card stacks: lists and reports are bare paper with hairlines.
- One primary per view: home `새 발표 자료`, editor `발표 시작`, results `엑셀로 내려받기`, settings modal `저장`, sign-in `로그인`, remote `다음`.

### 7.2 Home (`t1`) [`.deck`, `.deck-title`, `#new-deck`, `.tpl`]
- Heading row: `내 발표 자료` 28px Bold + count line; right: quiet `템플릿으로 시작` + primary `새 발표 자료`.
- Decks: 3 equal columns (2 below 1100px, 1 below 720px), gap 28px 24px. Card = cover (16:9 real miniature of the first interactive slide in the deck's theme, 1.5px ink edge, r16) + title 16px Bold (+ `지금 진행 중` live badge) + meta 13px + actions: secondary `발표 시작` / `발표 이어 하기`, quiet `편집`, `…` menu.
- Below, two columns `1fr 376px`: template gallery (4 miniature covers with name + contents line) and `지난 진행` (date tile 44px, title, stats line, `결과 ›`).
- First run (no decks): character 160px + `첫 발표 자료를 만들어 볼까요?` + the primary + the template gallery.
- Top bar carries `참여 코드로 들어가기` so the studio is also a door for participants.

### 7.3 Editor (`t2`) [`.ed-thumb`, `#add-slide`, `.title-input`, `.save-state`, `#settings-btn`, `#start-btn`]
- Grid `208px 1fr 316px`; below 1100px the inspector becomes 280px and the rail 168px; at 1024px it still fits (`shots/robust/t2-1024x768.png`). Below 900px the inspector turns into a bottom sheet opened by a `설정` button.
- Rail: real miniatures 154×87 (r8, hairline), number left, selected = 2px ink + 3px tangerine ring; drag to reorder; `슬라이드 추가` pinned at the bottom.
- Workbench: tools row (type chip, position + hint, 복제, 삭제), then the **canvas**: the real stage markup at `--u = canvasWidth / 177.78`, 2px keyline, r14. It is the only bright object.
- **On-canvas editing**: the question is `contenteditable` in place (selection frame + label); each option row is the real bar row with its label editable and a 30px `×` at the row end; `보기 추가` is a dashed ghost row under the last bar [`보기 추가` text hook]; example data is marked by the `예시 응답으로 보는 중` tag. Inputs in the inspector for question/options are removed.
- Presenter memo under the canvas (paper block, 13px).
- Inspector: segmented tabs `내용 | 모양 | 진행`; groups with a 13px text-2 label; rows are two-level (14px title + 12px helper) with a switch or segmented control. 내용: slide type, answer rules. 모양: result look (4 picture buttons; selected 2px ink), image. 진행: timer, hide results, points.

### 7.4 Results (`t3`) [`.res-card`, `.stats`, `#print-btn`, `#invite-btn`, `표로 보기`]
- Breadcrumb, title 28px + run line, actions right.
- KPI band: 4 columns between a 2px ink rule (top) and a hairline (bottom); label 13px, numeral 28px Bold, helper 12px.
- View switch (질문별 | 참가자별 | Q&A) + quiet `표로 보기`.
- One row per question: `44px | 1fr | 520px` — number, question 20px Bold + meta + the takeaway chip line, and a compact chart on the right (bars 22px with 1.5px ink edge, words in `--c*-text`). Hairline between rows. Print CSS hides the top bar, actions and the view switch and keeps the chart fills.

### 7.5 Remote (`t4`) [`#rm-next`]
One thumb, top to bottom: header (deck, live badge with headcount, menu) · current slide miniature (2px keyline) · position line · response meter · presenter memo (fills the free height) · four tool tiles 64px (결과 보기, 응답 마감, 타이머, 질문 with a count badge; the active one is ink-filled) · navigation row `84px | 1fr`, 72px high: `이전` secondary, `다음` primary with the next slide's title as a second line. The next button is always within 100px of the bottom edge.

### 7.6 Settings modal (`t5`), sign-in (`t6`), admin, check
- Settings: theme picker = three miniature covers of the deck's current slide in 종이 / 컬러 룸 / 나이트 [`.swatch`; the test's `라벤더` click becomes `컬러 룸`], pace segmented control, switch rows.
- Sign-in: two halves. Left: form 360px (아이디, 비밀번호, primary 로그인). Right (`--primary-soft`): `참여하러 오셨나요?` + code field + secondary `참여하기` + five characters on a ground line. `/` (code entry for participants) uses the right half full-screen on phones with a primary `참여하기` [`.code-input`].
- Admin and check pages: bare tables with hairlines, status chips `.good` / `.bad` [`.is-ok`, `.warn`, `.bad`], one primary.

---

## 8. Motion

Everything animates `transform`, `opacity`, `width`/`flex-basis` of bars and `font-size` of cloud words only. The stage gets data by polling once a second: **diff the previous state and patch nodes; never re-render a chart**, or nothing below can work.
`@media (prefers-reduced-motion: reduce)`: durations → 1ms, confetti and bounces off, numbers jump.

| Moment | What moves | Timing |
|---|---|---|
| Join (phone) | re-roll: character scales .8 → 1 with spring, field colour cross-fades; on 입장하기 the field grows from 47% to 50% and the bubble text swaps | `--t-base --ease-spring`; colour `--t-base` |
| Arrival (stage lobby) | new disc scales 0 → 1.15 → 1, name pill fades in 80ms later; previous newest shrinks to grid size; grid reflows with FLIP | 420ms spring; reflow `--t-base --ease-out`; headcount rolls |
| Submit (phone) | button presses (`--t-press`), option list slides down 8px and fades, scene field drops in from the top, character pops, bubble appears 120ms later, 12 confetti pieces fall once | scene `--t-scene --ease-out`; pop `--t-base` spring |
| Answers arriving (stage) | bar width and value number animate together; a stub "bumps" (`scaleX 1 → 1.04 → 1`) on each new answer; responder disc pops into the "방금" row; lockup number rolls | `--t-data --ease-out`; bump 180ms |
| Results shown | host panel fades and slides 2u right; bars re-scale to the leader | `--t-base`, then `--t-data` |
| Word cloud | `font-size` and colour only; new word fades in at its slot | `--t-data --ease-out` |
| Countdown | track width linear per second; disc rides it; last 5s: disc scales 1 → 1.08 each second; at 0 the disc fill turns `--st-bad` | `--ease-linear`; pulse 200ms |
| Reveal (quiz) | 400ms hold; wrong tiles sink (`translateY(lift)`, fill → sunken, 200ms, staggered 60ms); right tile lifts 0.6u and gets the green ring; badge stamps in (scale 1.4 → 1, rotate 0 → 3°); lockup number rolls 0 → n; winners' discs pop left to right (40ms stagger) | total ≈ `--t-scene` + 600ms |
| Right / wrong (phone) | right: field flashes to green, character jumps 12px, score ticket stamps in and counts up 0 → +942 (600ms), confetti once. wrong: field fades to `#e6dfd0`, character tilts −4° and back, sweat drop slides down | `--t-scene` |
| Leaderboard | rows move to new positions with FLIP (bottom-up: 5th first), scores roll, leader row turns gold last | row `--t-data --ease-out`, stagger 120ms |
| Podium | blocks rise from the floor 3rd → 2nd → 1st (600ms each, 300ms apart), characters drop onto them with a spring, crown falls last, then confetti: 56 pieces fall for 3s, 12 keep drifting | ≈ 3.2s total |
| Reactions | phone: tapped button scales .9 → 1, the glyph flies up 24px and fades. Stage: the glyph (6u, ink-stroked) rises from the bottom edge in a random column over 2.4s with a ±2u sine drift, fades in the last 30%; max 24 on screen | `--ease-out` |
| Slide change (stage) | outgoing chart area fades 120ms; incoming question rises 1.5u + fade, chart follows 80ms later | `--t-base --ease-out` |
| Modal / sheet / toast | see §4.12–4.14 | |

---

## 9. Themes

Three themes: `paper` (종이, default), `room` (컬러 룸), `night` (나이트). Class on the root: `theme-paper | theme-room | theme-night`; the slide type is `data-room` on `.stage` and `.phone`
(`lobby poll cloud open scale rank quiz qna content end`). Old ids map: `light`, `cream` → `paper`; `lavender`, `ocean` → `room`; `dark`, `plum` → `night` (server `THEMES` and `cleanSettings` accept the old ids and store the new).

| | 종이 | 컬러 룸 | 나이트 |
|---|---|---|---|
| Stage background | `#faf5ea` | per type: 객관식 `#bcdcff`, 워드클라우드 `#ffc2d4`, 주관식·로비 `#b4ead6`, 척도 `#dccfff`, 순위·시상대 `#ffe28f`, 퀴즈 `#ffcdb4`, Q&A `#d6ee9f`, 내용·마무리 `#faf5ea` | `#1e1c2a` |
| Ink / secondary | `#2b2d3a` / `#575661` | `#2b2d3a` / `#4a4a57` | `#fbf6ec` / `#b7b1c4` |
| Card / sunken / line | `#fffdf8` / `#f1e9d9` / `#e4d9c4` | `#fffdf8` / literal per room (tokens.css) | `#2a2838` / `#171520` / `#45425a` |
| Marks | `--c*` light fills, ink keyline | same | luminous `--c*`, keyline `#0d0c13` = a dark lip, **not** a visible outline; text on marks stays `#2b2d3a` |
| Data-coloured text | `--c*-text` | ink | luminous `--c*` |
| Lobby join panel | tangerine | white card | card `#2a2838`, cream text |
| Tracks, bubbles | sunken | white card | sunken |
| What never changes | layout, sizes, option hue per index, `--on-fill`, QR card (always light), status meanings | | |

**Phone**: 종이 and 컬러 룸 keep paper chrome; only `--room` (the header block on question screens) takes the room colour. 나이트 re-points the chrome tokens inside `.phone` — and inside `.st-chrome`, the presenter's own tools on the stage (toolbar, panels, dialogs) — (dark page, card, cream ink, lighter outline) so a phone in a dim room does not glare; scene fields keep the character's pastel with ink text. The studio is never themed.

---

## 10. Voice

1. 해요체 everywhere (`~해요`, `~해 주세요`, `~할게요`). No 합니다체, no 반말, no English UI words where a Korean one exists (`리셋` → `다시 시작`).
2. Buttons are verbs, 2–6 characters: 입장하기, 보내기, 이 순서로 보내기, 별점 보내기, 발표 시작, 발표 이어 하기, 슬라이드 추가, 보기 추가, 복제, 삭제, 저장, 취소, 다음, 이전, 다시 뽑기, 응답 고치기, 하나 더 보내기, 엑셀로 내려받기, 링크 복사, 참여하기, 로그인.
3. The stage speaks to the room, in one short sentence, never to the presenter: no key names, no "Enter를 눌러", no "발표자". The phone speaks to one person.
4. Numbers with units, no space: `12명`, `57%`, `2,840점`, `1.2초`, `47개`. "N명 중 M명". Thousands separators always.
5. Errors say what to do: `코드를 다시 확인해 주세요`, not `잘못된 코드`.
6. Speech bubbles ≤ 8 characters, with `!` allowed only there and on celebration headings.
7. Anonymous by default: wherever a name could be attached, say whether it is (`투표와 의견에는 이름이 붙지 않아요`).

Glossary (use exactly these words):

| Concept | Word | Not |
|---|---|---|
| deck | 발표 자료 | 프레젠테이션, 덱 |
| slide | 슬라이드 | 페이지 |
| live session | 발표 / 진행 | 세션 |
| presenter | 발표자 | 호스트, 진행자 |
| participant | 참가자 (UI to them: 님) | 유저, 청중 |
| big screen | 큰 화면 | 무대, 스크린, 발표 화면 |
| join code | 참여 코드 | 핀, PIN, 입장 코드 |
| join | 입장 (button 입장하기), 참여 (from the studio door) | 로그인 |
| answer (noun) | 응답 (quiz: 답) | 투표 (only for 공감 투표) |
| submit | 보내기 | 제출, 전송 |
| option | 보기 | 선택지, 옵션 |
| multiple choice | 객관식 | 투표 |
| open-ended | 주관식 | 오픈 텍스트 |
| word cloud | 워드클라우드 | 단어 구름 |
| scale | 척도 | 스케일 |
| ranking | 순위 (매기기) | 랭킹 |
| leaderboard / podium | 순위표 / 최종 순위 | 리더보드 |
| correct / wrong | 정답 · 맞혔어요 / 아쉬워요 | 오답!, 틀렸어요 |
| closed | 마감 · 응답이 마감됐어요 | 종료 (종료 is for the whole 발표) |
| upvote | 공감 | 좋아요, 추천 |
| reaction | 반응 | 이모지 |
| results report | 결과 | 리포트 |
| remote | 리모컨 | 컨트롤러 |
| character / nickname | 캐릭터 / 이름 | 아바타, 닉네임 |
| themes | 종이 / 컬러 룸 / 나이트 | 라이트, 다크 |

Strings the regression test waits for (`HOOKS.md`) stay as they are unless the test is changed in the same commit; the ones this design rewords: `제출했어요` → `잘 받았어요`, `정답! +N점` → `맞혔어요!` + `+N점`, `라벤더` → `컬러 룸`, `현재 1위` → `지금 순위`.

---

## 11. Accessibility floor

- Text contrast ≥ 4.5:1 (all `--ink`, `--text-2`, `--text-3` pairs pass on paper, card and sunken); large data-coloured type ≥ 3:1 (`--c*-text` ≥ 3.7:1). Only `--on-fill` on colour fills (≥ 5:1 on all eight).
- Every control has an edge ≥ 3:1 against its surroundings: `--outline` (3.5:1) or ink. A colour step alone is never an edge.
- Colour is never the only carrier: option number on every mark, check on selected, icon + word on right/wrong, ↑↓ on movement.
- Focus: `:focus-visible { box-shadow: var(--ring) }` on every interactive element (3px ink ring, 2px gap; cream ring on 나이트 phone). Never tangerine.
- Targets ≥ 44×44px on phone and remote (options 60px, reaction 52px, stars 52px, quiz tiles ≥ 120px); ≥ 32px in the studio with ≥ 8px between.
- Stage minimum text `max(2.4u, 2.2vh)`; anything people must read to act (code, URL, option labels, values) ≥ `--st-body`.
- Inputs ≥ 16px (no iOS zoom). `lang="ko"`. Icon buttons have `aria-label`; stars are a `radiogroup`; the countdown has `aria-live="off"` and the result scene heading `aria-live="polite"`.
- Reduced motion honoured (§8). No flashing: nothing blinks faster than 1 Hz.
- Works at 320×568 and 360×640 without covering answers; at 200% text zoom the phone body scrolls and the footer stays.

---

## 12. Fonts

- Family **LINE Seed KR** (LINE Seed Sans KR, © LY Corporation / LINE, SIL OFL 1.1; the licence names no Reserved Font Name, so the slices keep the original internal name). Licence text: `fonts/LINESeedKR-OFL.txt` (ship it as `public/fonts/LICENSE.txt`).
- `fonts/lineseed.css` declares 93 unicode-range slices × 2 weights (`lineseed.400.subset.N.woff2`, `lineseed.700.subset.N.woff2`), url prefix `/fonts/`, `font-display: swap`, same 92-range scheme as the current Pretendard build plus one leftover slice. 12,307 code points, all 11,172 Hangul syllables.
- Size: 186 files, 1,867,172 bytes (Regular 960 KB, Bold 907 KB). `lineseed.css` is 95 KB raw, 23.6 KB gzip, 7.5 KB brotli — **serve it compressed**.
- Measured on the mocks (`tools/fontcheck.js`, results in `fonts/measure.json`): join screen 16 requests / 143.8 KB; whole 12-screen phone journey 237 KB cumulative; stage lobby 204 KB; results slide 116 KB; studio home 228 KB.
- Rare syllables (뷁 똠 쫙 햏 꿹 쀍) render from the web font in both weights; characters the font lacks (Hanja, kana, emoji) fall through to `'Malgun Gothic', 'Apple SD Gothic Neo', sans-serif` and the system emoji font (`shots/fonts/fonttest.png`).
- `<link rel="preload">` nothing by default on the phone. On the stage, warm both weights during the lobby (§3.11).

Tools: `node tools/build.js` (writes the HTML) · `node tools/render.js` (serves this folder so `/fonts/` resolves, writes `shots/`) · `node tools/render.js s3 night 1024x768` (one shot) · `python3 tools/sheet.py` (contact sheets) · `node tools/fontcheck.js` (font proof + byte counts) · `node tools/render.js --serve` (open `http://127.0.0.1:4173/s3.html?theme=room`).

---

## 13. File map — what changes where

New files: `public/css/tokens.css` (this folder's file, unchanged), `public/fonts/lineseed.css` + 186 slices + licence. Delete: `public/fonts/PretendardVariable.subset.*.woff2`.
Every HTML page links `/fonts/lineseed.css`, `tokens.css`, `ui.css`, then its page CSS.

### CSS
| File | Change |
|---|---|
| `public/css/ui.css` | Remove the `:root` token block, `--brand*`, the three blur shadows, `--t-*` tint pairs (all replaced by tokens.css). Base rules from mock.css "base". Rewrite `.btn` (+ `.primary .quiet .danger .sm .lg`, `.icon-btn`), `.input`, `.field`, `.switch`, `.seg`, `.chip`, `.badge`, `.modal`, `.modal-foot`, `.menu-item`, `.sheet`, `.toast`, `.ava`, `.face`, `.numbox/.dg`, focus ring, reduced-motion block, empty/loading state. No `font-weight` other than 400/700; no `letter-spacing` below 40px. |
| `public/css/viz.css` | Replace the six `.theme-*` blocks with nothing (themes live in tokens.css); delete `--series*`, `--stage-*`. Rewrite every chart on the mark: `.vz-rows/.vz-row/.vz-row-val` (§4.7), `.vz-cols/.vz-col/.vz-col-bar/.vz-col-val`, `.vz-donut`, `.vz-word`, `.vz-card`, `.vz-spot-text`, `.vz-avg`, `.vz-spider`, `.vz-grid-xy`, `.vz-pin-area/.vz-pin-layer`, `.vz-num-stats/.vz-stat`, `.vz-brow/.vz-bava/.vz-bname` (leaderboard), `.vz-podium/.vz-podium-seat/.vz-podium-name`, `.vz-qrow/.vz-votes/.vz-cvotes`, `.vz-person`, quiz `.tile`, `.lock`, `.bubble`, `.confetti`. All sizes in `u` via the `--st-*` tokens so the same CSS draws miniatures. |
| `public/css/present.css` | `.stage` shell (padding, `--u`), `.st-q` tiers [`.st-q`], eyebrow, join ticket, footer (progress dots, meter) [`.st-clock`, `.st-clockwrap` become the timer row], lobby [`.lobby`, `.lobby-code`], collecting panel, `.st-hero` → lockup, reactions layer [`.st-rx`], Q panel [`.qpanel`, `.qpanel-wait`], blank [`.blank`], presenter toolbar [`.tool`] (pointer-summoned, ink), join overlay, closing scene. Remove `kbd` hints from audience view. |
| `public/css/play.css` | `.phone` shell with `.p-field / .p-head / .p-body / .p-foot`, scenes, `.opt`, `.ptile`, timer [`.pl-timer`], ranking [`.rank-opt`], scale, points, text field + `.kb` mode, reaction tray [`.rx-btn`], recap, score ticket, stats, stars [`.stars`, `.rate`, `.rate-btns`], join [`.join-form`, `.join-ava`, `.name-row`, `.join-note`], Q&A sheet [`.q-form`, `.q-item`, `.upv`, `.vote-item`, `.vote-left`], night re-pointing is in tokens.css. Delete the three-row bottom bar. |
| `public/css/studio.css` | Top bar, home [`.deck`, `.tpl`], editor grid, rail [`.ed-thumb`], workbench + canvas + selection frame, inspector [`.mod-row`, `.type-pick`, `.type-card`, `.swatch`, `.opt-row`], results [`.res-card` as a bare row, `.result-card`, `.stats` as the KPI band], remote, settings, sign-in door, admin tables [`.track`, `.pin-box`, `.mark`]. Delete white-card stacks and all shadows. |

### JS
| File | Change |
|---|---|
| `public/js/common.js` | `THEMES` → `[{id:'paper',name:'종이'},{id:'room',name:'컬러 룸'},{id:'night',name:'나이트'}]` + `themeOf(oldId)` mapping; `ROOM_OF = {choice:'poll', cloud:'cloud', open:'open', scale:'scale', ranking:'rank', points:'rank', quiz:'quiz', qna:'qna', content:'content', …}`. `brand()` returns the character-face logo SVG. `icon()` set redrawn at stroke 2, round caps (paths in `tools/build.js` `ICON`). `reactionIcon()` → the five ink-stroked glyphs (`REACT`). `modal()`, `menu()`, `toast()` markup per §4.12–4.14; add `sheet()`. `topbar()` per §4.11 with the participant door link. `mini()` renders the real stage markup into a `.mini-wrap` and sets `--u` (no second drawing path). `qrSvg()` fill `#2b2d3a`, always on `--fill-paper`. Add `num.box()` / `rollNumber(el, to)` implementing §3.9. |
| `public/js/avatars.js` | `markup(code, {bare})` (no background rect), `bg(code)`; moods 4 놀람, 5 아쉬움, 6 환호 (`moods: 7`, server `AVATAR` range updated; join still randomises 0–3). `el()` keeps class `.ava`; add `.face` variant. No ring drawn in SVG. |
| `public/js/viz.js` | Every chart patches nodes from a diff (keep `ensure()`; key every row/word/card by option id or text) and animates per §8. `rows()` → §4.7 markup (number inside the bar, value outside, stub at 0); `columns()`, `donut()`, `dots()`, `cloud()` (stable slots from `layoutCloud`, font-size only, top-8 colours, no rotation), `open()` (9 newest notes, `방금`), `spotlight()`, `scale()` (rail + bar + mean), `spider()`, `ranking()`, `points()`, `grid()`, `pin()`, `number()`, `board()` (FLIP, leader row), `qna()` (featured + next three), `content()` (title composition with host), `crowd()` (lobby tiers). Colours only via `--c{i}`; remove `--series`. `options()` (pre-vote list) is replaced by the stub state of `rows()`. |
| `public/js/present.js` | `apply()/render()` diff state. `renderChrome()` → eyebrow + ticket + footer; `renderMeta()` → meter sentence; `renderClock()` → timer row with riding disc; `hero()` → lockup; `renderLobby()` per §5.2; add `renderCollecting()` (§5.3) and `renderClosing()` (never `location =` to an admin page at the end); `renderReactions()` per §8; `renderTools()` shows only on pointer move in the bottom 15%, cursor hides after 2.5s idle; key presses never show it; `toggleKeys()` overlay is presenter-only styling. Set `data-room` and theme class on the root; preload fonts during the lobby. |
| `public/js/play.js` | Screen = `.p-field` + body + footer; `renderHead()` → `.p-head` in the field; `renderFoot()` → footer rule §6.2; `joinForm()` → scene with prefilled nickname, `다시 뽑기`, focus on name; add `scene(kind)` for sent / closed / right / wrong / final / ended (§6.4) with `aria-live`; `renderTimer()` inside the field; `openQna()` → bottom sheet; `confetti()` → one-shot flat pieces; keyboard mode via `visualViewport`; options get `--c{i}`; quiz tiles submit on tap; star rating scene. Apply theme class + `data-room` from the session. |
| `public/js/edit.js` | Layout per §7.3. `renderStage()` mounts the real stage in the canvas with on-canvas editing (contenteditable question, option labels, `×`, ghost `보기 추가`), `listEditor()` shrinks to non-text options (image, correct answer) in the inspector; `renderPanel()` → three tabs with two-level rows; `renderList()/refreshThumb()` use `LP.mini`; `openSettings()` → theme covers + pace + switches; `pickType()` → gallery of miniature type cards. |
| `public/js/app.js` | Home per §7.2: deck cards with live covers, live badge, first-run state, `pickTemplate()` gallery with miniatures, run history list. |
| `public/js/results.js` | Report per §7.4: KPI band, view switch, one bare row per question with compact charts, takeaway line, print/link/excel actions, toast on copy. |
| `public/js/remote.js` | §7.5 layout; tools as four tiles; next button shows the next slide title; memo block. |
| `public/js/admin.js` | Bare tables, status chips, one primary; confirm dialogs with `.btn.danger`. |
| `public/js/index.js` | Code entry on the door layout (phone: full screen, primary `참여하기`); link to presenter sign-in. |
| `public/js/login.js` | Sign-in per §7.6 (two halves), errors under the field. |
| `server/live.js` | `THEMES = ['paper','room','night']` with old-id mapping in `cleanSettings`; `AVATAR` mood range. No behaviour change. |
| `test/e2e.js` | Update the reworded strings (§10) and the theme click; all class hooks in `HOOKS.md` are kept. |

Suggested split: (A) tokens + fonts + `ui.css` + `common.js` + `avatars.js`; (B) `viz.css` + `viz.js`; (C) `present.css` + `present.js`; (D) `play.css` + `play.js`; (E) `studio.css` + `edit.js` + `app.js` + `results.js` + `remote.js` + `admin.js` + `index.js` + `login.js`. B–E depend only on A.

---

## 14. Mock index

| Screen | File | Shot |
|---|---|---|
| Stage S1–S13: 로비, 응답 받는 중, 객관식 결과, 워드클라우드, 퀴즈 문제, 정답 공개, 시상대, 주관식 카드, 척도, 순위표, Q&A, 내용, 마무리 | `s1.html` … `s13.html` (`?theme=paper|room|night`) | `shots/stage/`, themes in `shots/themes/`, `shots/themes-extra/` |
| Phone P1–P12: 입장, 대기, 객관식, 보냈어요, 퀴즈, 정답, 키보드 입력, 순위, 마감, 오답, 최종 순위, 종료·별점 | `p1.html` … `p12.html` | `shots/phone/`, themed `shots/themes/p*` |
| Studio T1–T6: 홈, 편집기, 결과, 리모컨, 설정, 로그인 | `t1.html` … `t6.html` | `shots/studio/` |
| Robustness | — | `shots/robust/` (1024×768, 1366×768, 1920×1080, 360×640, 320×568) |
| Font proof | `fonttest.html` | `shots/fonts/fonttest.png` |
