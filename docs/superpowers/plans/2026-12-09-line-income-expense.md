# LINE Income/Expense Bot on Spliit — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fork Spliit and add a LINE Messaging API bot so friends/family can record personal, group and trip income/expenses from LINE chats and get summaries, plus Thai UI and income support on the web.

**Architecture:** Spliit (Next.js App Router + tRPC + Prisma 7 + Postgres) is kept intact; we add a migration (entry kind, group mode/status, `LineChat`, participant LINE fields), a pure parsing/formatting layer in `src/lib/line/`, a Prisma-backed `LineStore`, an event handler that depends only on interfaces, and a webhook route. Income is stored as a **negative amount with `kind = INCOME`**, so Spliit's existing share/balance math already gives the spec's "refund split evenly" behaviour in groups with no change to `balances.ts`.

**Tech Stack:** TypeScript, Next.js, Prisma 7 (`@prisma/adapter-pg`), Jest (next/jest), `@line/bot-sdk` (latest), next-intl.

**Spec:** `docs/superpowers/specs/2026-12-09-line-income-expense-design.md`

## Global Constraints

- Node ≥ 24, npm ≥ 11 (machine has Node 26.13.1, npm 11.20.0).
- Fork: `spliit-app/spliit` → `aittphonsteam99-max/line-spliit`; repo root = `C:\Users\aittp\OneDrive\รับ-จ่าย`. Keep upstream `LICENSE` (MIT) and add an attribution line in README.
- Work on branch `feat/line-bot`; never push to `main` of upstream.
- No local Postgres/Docker: install with `npm install --ignore-scripts` then `npx prisma generate`. Tests mock Prisma (pattern: `src/lib/api.test.ts`). Migration SQL is generated with `npx prisma migrate diff --from-schema <old> --to-schema prisma/schema.prisma --script` (no DB needed).
- Env (all optional in `src/lib/env.ts` so the web app runs without LINE): `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`. Links use Spliit's existing `BASE_URL` (spec said `NEXT_PUBLIC_BASE_URL`; `BASE_URL` is what Spliit already uses).
- Currency for LINE-created groups: `currency: '฿'`, `currencyCode: 'THB'`. Amounts in minor units (satang). Spliit cap: `amount <= 10_000_000_00`.
- Calendar days are Asia/Bangkok (UTC+7, no DST).
- Reply only (reply token); never push messages.
- Group-chat triggers: entry lines MUST start with `-` (expense) or `+` (income); other non-command text is silently ignored. 1:1: bare `title amount` = expense.
- Every saved entry reply states where it went (group/trip name) and how many people it was split between.
- Touch upstream files minimally; new logic lives in `src/lib/line/` and `src/app/api/line/`.
- Verification gate for every task: `npm test`, `npm run check-types`, `npm run lint` pass.

## Review Focus

1. **LINE redelivers a webhook event** (timeout/retry) → the entry must not be saved twice. Dedupe by `webhookEventId` stored in the expense `notes` as `line:<webhookEventId>`; test in Task 8.
2. **Mixed message in a group** (`-ข้าว 60\nคุยเล่น\n-อะไร`) → save the valid line, ignore the chat line, report the invalid `-` line; nothing else saved. Test in Tasks 5 and 8.
3. **`ลบ` when the sender has no entries in the current group/trip** → friendly reply, nothing deleted (never deletes someone else's). Test in Task 7.
4. **Trip state misuse**: `/ทริป` while a trip is open, `/จบทริป` with none open, `/ทริป`/`/เข้าร่วม` in a 1:1 chat → explanatory reply, no state change. Test in Task 8.
5. **Group message without `source.userId`** (LINE omits it in some clients) → entries/commands that need a sender reply "ระบุผู้ส่งไม่ได้" and save nothing. Test in Task 8.

---

### Task 1: Fork, local repo, env, baseline green

**Files:**
- Modify: `src/lib/env.ts` (add two optional vars), `.env.example` (append LINE block), `README.md` (one attribution/fork paragraph at top)
- Keep: `docs/superpowers/**` (already in folder)

**Interfaces:**
- Produces: `env.LINE_CHANNEL_SECRET?: string`, `env.LINE_CHANNEL_ACCESS_TOKEN?: string`

- [ ] **Step 1:** `gh repo fork spliit-app/spliit --fork-name line-spliit --clone=false`
- [ ] **Step 2:** In the project folder: `git init -b main`, `git remote add origin https://github.com/aittphonsteam99-max/line-spliit.git`, `git remote add upstream https://github.com/spliit-app/spliit.git`, `git fetch origin main`, `git checkout -f -B main origin/main` (existing `docs/` is untracked and survives), then `git checkout -b feat/line-bot`.
- [ ] **Step 3:** `npm install --ignore-scripts && npx prisma generate`; then `npm test` → Expected: all upstream suites PASS (record count).
- [ ] **Step 4:** Add the two vars to the env schema as `z.string().trim().optional()`; add `.env.example` lines `# LINE_CHANNEL_SECRET=` and `# LINE_CHANNEL_ACCESS_TOKEN=` with a one-line comment; add README fork note ("Fork of Spliit (MIT) with a LINE bot — see docs/line-setup.th.md").
- [ ] **Step 5:** `npm test && npm run check-types && npm run lint` → PASS.
- [ ] **Step 6:** Commit `chore: fork setup, LINE env vars, design docs` (include `docs/superpowers`).

### Task 2: Schema + migration

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261209000000_line_bot/migration.sql`

**Interfaces:**
- Produces (generated client): `EntryKind {EXPENSE, INCOME}`, `GroupMode {PERSONAL, SHARED, TRIP}`, `GroupStatus {ACTIVE, CLOSED}`; `Expense.kind`; `Group.mode`, `Group.status`, `Group.lineChatId?`; `Participant.lineUserId?`, `Participant.active` (default true), `@@unique([groupId, lineUserId])`; `model LineChat { id String @id; type String; homeGroupId String? @unique; activeTripId String? @unique; groups Group[]; createdAt DateTime @default(now()) }` (exact shape in spec §5).

- [ ] **Step 1:** Copy current schema to scratch (`git show HEAD:prisma/schema.prisma > <scratch>/old.prisma`), edit schema per spec §5 plus `active Boolean @default(true)` on Participant.
- [ ] **Step 2:** Generate SQL: `npx prisma migrate diff --from-schema <scratch>/old.prisma --to-schema prisma/schema.prisma --script > prisma/migrations/20261209000000_line_bot/migration.sql`. Expected: CREATE TYPE ×3, ALTER TABLE for Expense/Group/Participant, CREATE TABLE "LineChat", unique indexes, FK Group.lineChatId → LineChat.id.
- [ ] **Step 3:** `npx prisma validate && npx prisma generate && npm run check-types && npm test` → PASS.
- [ ] **Step 4:** Commit `feat(db): entry kind, group mode/status, LineChat, participant LINE fields`.

### Task 3: Income on the web (kind end-to-end)

**Files:**
- Modify: `src/lib/schemas.ts` (expense form schema: `kind: z.enum(['EXPENSE','INCOME']).default('EXPENSE')`)
- Modify: `src/lib/api.ts` — `createExpense` and `updateExpense` write `kind`; `getGroupExpenses` selects `kind`
- Modify: `src/lib/totals.ts` — `getTotalGroupSpending` and `getTotalActiveUserPaidFor` skip `kind === 'INCOME'`; add `getTotalGroupIncome(expenses): number` (sum of `-amount` over INCOME, positive result)
- Modify: `src/app/groups/[groupId]/expenses/expense-form.tsx` — รายจ่าย/รายรับ toggle (radio); on submit INCOME ⇒ `amount = -Math.abs(amount)`; when editing an INCOME entry show the absolute value
- Modify: `src/app/groups/[groupId]/expenses/expense-card.tsx` — INCOME shows `+` and a green amount
- Modify: `messages/en-US.json` — new keys for the toggle/labels (Thai added in Task 5)
- Test: `src/lib/totals.test.ts`, `src/lib/api.test.ts`, `src/lib/schemas.test.ts`

**Interfaces:**
- Produces: `ExpenseFormValues.kind: 'EXPENSE' | 'INCOME'`; `getGroupExpenses(...)[n].kind`; `getTotalGroupIncome(expenses): number`.
- Convention for all later tasks: **INCOME rows have `amount < 0` and `kind: 'INCOME'`**.

- [ ] **Step 1: Failing tests**
  - `schemas.test.ts`: parsing a valid form object without `kind` yields `kind === 'EXPENSE'`.
  - `totals.test.ts`: expenses `[{amount: 1000, kind:'EXPENSE'}, {amount: -400, kind:'INCOME'}]` → `getTotalGroupSpending === 1000`, `getTotalGroupIncome === 400`.
  - `api.test.ts`: `createExpense({...values, kind:'INCOME', amount:-500}, 'group-1')` calls `prisma.expense.create` with `data.kind === 'INCOME'` and `data.amount === -500`.
- [ ] **Step 2:** `npx jest src/lib/totals.test.ts src/lib/api.test.ts src/lib/schemas.test.ts` → FAIL.
- [ ] **Step 3:** Implement the listed changes.
- [ ] **Step 4:** Tests + check-types + lint → PASS. Fix any upstream test fixture that now needs `kind` (add `kind: 'EXPENSE'`).
- [ ] **Step 5:** Commit `feat: income entries (kind) on web, totals exclude income`.

### Task 4: Protect participants of LINE-linked groups

**Files:**
- Modify: `src/lib/api.ts` `updateGroup` — if `existingGroup.lineChatId` and any existing participant is missing from the form, `throw new Error('Cannot remove participants from a LINE-linked group')`; never touch `lineUserId`/`active`
- Modify: `src/components/group-form.tsx` (~line 307) — hide the remove button for participants that already have an `id` when the group has `lineChatId` (pass a `lineLinked?: boolean` prop from the edit page)
- Test: `src/lib/api.test.ts`

- [ ] **Step 1: Failing tests** — `updateGroup` on a group with `lineChatId:'C1'` and participants `[p1,p2]`, form `[p1]` → rejects with that message and `prisma.group.update` not called; same form on a group with `lineChatId:null` → `update` called.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Gate → PASS.
- [ ] **Step 5:** Commit `feat: block participant removal in LINE-linked groups`.

### Task 5: Thai locale

**Files:**
- Create: `messages/th-TH.json` (full translation of `en-US.json`, incl. Task 3 keys)
- Modify: `src/i18n/request.ts` — add `'th-TH': 'ไทย'` to `localeLabels`
- Create test: `src/i18n/th-locale.test.ts`

Thai is chosen automatically for LINE in-app browsers via Accept-Language (existing `getUserLocale` matching); no default-locale change (the fallback merge base must stay `en-US`).

- [ ] **Step 1: Failing test** — flattened key set of `th-TH.json` equals that of `en-US.json`; `locales` contains `'th-TH'`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Translate + register. **Step 4:** Gate → PASS.
- [ ] **Step 5:** Commit `feat(i18n): Thai locale`.

### Task 6: Message parser + category guesser (pure)

**Files:**
- Create: `src/lib/line/parse.ts`, `src/lib/line/categories.ts`
- Test: `src/lib/line/parse.test.ts`, `src/lib/line/categories.test.ts`

**Interfaces:**
- Produces:
```ts
export type ChatType = 'user' | 'group' | 'room'
export type EntryKind = 'EXPENSE' | 'INCOME'
export type ParsedEntry = { kind: EntryKind; title: string; amountMinor: number; mentionNames: string[]; mentionSelf: boolean }
export type Command =
  | { type: 'summary'; period: 'current' | 'lastMonth' }
  | { type: 'recent' } | { type: 'deleteLast' } | { type: 'link' } | { type: 'help' }
  | { type: 'tripStart'; name: string } | { type: 'tripEnd' } | { type: 'join' } | { type: 'leave' }
export type ParseResult =
  | { type: 'command'; command: Command }
  | { type: 'entries'; entries: ParsedEntry[]; invalidLines: string[] }
  | { type: 'ignore' }      // group chatter
  | { type: 'unknown' }     // 1:1 text we don't understand
export function parseAmount(raw: string): number | null          // minor units
export function parseMessage(text: string, chatType: ChatType): ParseResult
export function guessCategoryId(title: string, kind: EntryKind): number
export function categoryLabelTh(categoryId: number): string      // covers ids 0–43
```

Rules: whole trimmed message equal to a command word → command (`สรุป`, `สรุป เดือนที่แล้ว`, `ล่าสุด`, `ลบ`, `ลิงก์`, `วิธีใช้`, `/ทริป <name>` (name required, else `unknown`/`ignore`), `/จบทริป`, `/เข้าร่วม`, `/ออก`). Otherwise per line: group/room lines must start with `-`/`+`; 1:1 lines may omit the sign (= expense). Line grammar after sign: `<title> <amount>[ บาท|฿][ @name…]`; `@ฉัน` sets `mentionSelf`. `parseAmount` accepts `1,200`, `45.50`, `๑๒๐๐`; rejects ≤0, >2 decimals, > `10_000_000_00` minor. Category keywords (decider's list, minimum): ข้าว/อาหาร/ชาบู/หมูกระทะ→8, กาแฟ/ชา/ขนม→7, ตลาด/7-11/เซเว่น/โลตัส/บิ๊กซี→9, เบียร์/เหล้า→10, grab/แท็กซี่/วิน→35, bts/mrt/รถไฟ/รถบัส→29, น้ำมัน→31, ที่พัก/โรงแรม/โฮสเทล→32, ที่จอด→33, ตั๋วเครื่องบิน/เครื่องบิน→34, ค่าห้อง/ค่าเช่า→18, ค่าไฟ→38, ค่าน้ำ→42, เน็ต/โทรศัพท์→41, ยา/หมอ/โรงพยาบาล→25, เสื้อ/รองเท้า→21; INCOME → 0; no match → 0. Case-insensitive.

- [ ] **Step 1: Failing tests** (table-driven):
  - `parseAmount`: `'60'→6000`, `'45.50'→4550`, `'1,200'→120000`, `'๑๒๐๐'→120000`, `'0'→null`, `'-5'→null`, `'1.234'→null`, `'10000001'→null`.
  - `parseMessage('ข้าว 60','user')` → entries `[{kind:'EXPENSE',title:'ข้าว',amountMinor:6000,mentionNames:[],mentionSelf:false}]`.
  - `parseMessage('ข้าว 60','group')` → `{type:'ignore'}`.
  - `parseMessage('-ที่พัก 3000 บาท','group')` → EXPENSE 300000 title `ที่พัก`.
  - `parseMessage('+มัดจำคืน 500','group')` → INCOME 50000.
  - `parseMessage('-ข้าว 600 @เอ @บี @ฉัน','group')` → `mentionNames:['เอ','บี'], mentionSelf:true`, title `ข้าว`.
  - `parseMessage('-ข้าว 60\nคุยเล่น\n-อะไร','group')` → 1 entry, `invalidLines:['-อะไร']`.
  - `parseMessage('เจอกันห้อง 302','group')` → `ignore`; same in `'user'` → entries (title `เจอกันห้อง`, 30200) — accepted 1:1 behaviour per spec.
  - `parseMessage('สวัสดี','user')` → `unknown`.
  - commands: `'สรุป'`, `'สรุป เดือนที่แล้ว'`, `'/ทริป เชียงใหม่'` → `{type:'tripStart',name:'เชียงใหม่'}`, `'/จบทริป'`, `'ลบ'`.
  - `guessCategoryId('ข้าวมันไก่','EXPENSE')===8`, `('Grab กลับบ้าน')===35`, `('อะไรก็ได้')===0`, `('เงินเดือน','INCOME')===0`; `categoryLabelTh(8)==='กินนอกบ้าน'`.
- [ ] **Step 2:** `npx jest src/lib/line` → FAIL. **Step 3:** Implement. **Step 4:** Gate → PASS.
- [ ] **Step 5:** Commit `feat(line): message parser and category guesser`.

### Task 7: Reply text formatting + summaries (pure)

**Files:**
- Create: `src/lib/line/format.ts`
- Test: `src/lib/line/format.test.ts`

**Interfaces:**
- Consumes: `getBalances`, `getSuggestedReimbursements` from `src/lib/balances.ts`; expense rows shaped like `getGroupExpenses` output (with `kind`); `categoryLabelTh`.
```ts
export type GroupLike = { id: string; name: string; mode: 'PERSONAL'|'SHARED'|'TRIP'; participants: { id: string; name: string; active: boolean }[] }
export function formatBaht(minor: number): string                 // 300000 → "3,000 ฿", 4550 → "45.50 ฿"
export function bangkokDay(now: Date): string                       // "YYYY-MM-DD" in UTC+7
export function bangkokToday(now: Date): Date                       // UTC-midnight Date of that day (Spliit date-only)
export function groupLink(baseUrl: string, groupId: string): string // `${baseUrl}/groups/${groupId}`
export function entrySavedText(p: { group: GroupLike; entries: { kind: EntryKind; title: string; amountMinor: number; splitCount: number }[]; invalidLines: string[] }): string
export function personalSummaryText(expenses: Expense[], now: Date, period: 'current'|'lastMonth', link: string): string
export function groupSummaryText(group: GroupLike, expenses: Expense[], link: string): string
export function recentText(expenses: Expense[]): string             // up to 10, newest first
export function helpText(chatType: ChatType): string
export function deletedText(title: string, amountMinor: number): string
```

- [ ] **Step 1: Failing tests**
  - `formatBaht(300000)==='3,000 ฿'`, `formatBaht(4550)==='45.50 ฿'`.
  - `bangkokDay(new Date('2026-12-09T18:30:00Z'))==='2026-12-10'`.
  - `entrySavedText` for trip `เชียงใหม่`, one EXPENSE 300000 split 4 → contains `✅ ที่พัก 3,000 ฿` and `ทริปเชียงใหม่` and `หาร 4 คน`; with `invalidLines:['-อะไร']` → contains `อ่านไม่ออก: -อะไร`.
  - `personalSummaryText` with today expense 6000, this-month income -2500000 (kind INCOME), last-month expense 999 → `current` text contains `วันนี้` `60 ฿`, `รายรับ 25,000 ฿`, `คงเหลือ 24,940 ฿` and not the last-month item; `lastMonth` contains `9.99 ฿`.
  - `groupSummaryText`: A pays 4000 split A,B; B pays 1000 split A,B → contains `รวม 50 ฿` and `B → A 15 ฿`.
  - `groupSummaryText` with an INCOME −2000 paid by A split A,B (refund) reduces totals: total line shows `รวม 30 ฿` for the above plus refund.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (wording beyond asserted fragments is the builder's). **Step 4:** Gate → PASS.
- [ ] **Step 5:** Commit `feat(line): reply formatting and summaries`.

### Task 8: LineStore (Prisma-backed)

**Files:**
- Create: `src/lib/line/store.ts`
- Test: `src/lib/line/store.test.ts` (mock `@/lib/prisma` and `@/lib/api` like `src/lib/api.test.ts`)

**Interfaces:**
- Consumes: `createGroup`, `createExpense`, `deleteExpense`, `getGroupExpenses` from `src/lib/api.ts`; `bangkokToday`; `guessCategoryId`.
```ts
export type Source = { chatType: ChatType; chatId: string; userId?: string }   // chatId = userId | groupId | roomId
export type Target = { chatId: string; group: GroupLike; isTrip: boolean }
export interface LineStore {
  resolveTarget(src: Source, ownerName?: string): Promise<Target>               // creates LineChat + home group (PERSONAL for user, SHARED otherwise, name "ส่วนตัว"/"กลุ่ม") on first use; returns active trip if set
  ensureParticipant(groupId: string, lineUserId: string, name: string): Promise<{ id: string; name: string }> // upsert by (groupId,lineUserId); sets active=true
  findParticipantByName(groupId: string, name: string): Promise<{ id: string } | null>
  hasEventBeenRecorded(groupId: string, webhookEventId: string): Promise<boolean> // notes startsWith `line:${id}`
  createEntry(p: { groupId: string; payerId: string; splitAmongIds: string[]; kind: EntryKind; title: string; amountMinor: number; webhookEventId: string; now: Date }): Promise<void>
  deleteLastOwnEntry(groupId: string, participantId: string): Promise<{ title: string; amountMinor: number } | null>
  listExpenses(groupId: string): Promise<Expense[]>
  startTrip(chatId: string, name: string): Promise<GroupLike | 'already-active'>
  endTrip(chatId: string): Promise<GroupLike | 'none-active'>                    // status CLOSED, clears activeTripId
  setParticipantActive(groupId: string, lineUserId: string, active: boolean): Promise<boolean>
}
export const prismaLineStore: LineStore
```
`createEntry` builds an `ExpenseFormValues` for `createExpense`: `expenseDate: bangkokToday(now)`, `category: guessCategoryId(title, kind)`, `amount: kind==='INCOME' ? -amountMinor : amountMinor`, `paidBy: payerId`, `paidFor: splitAmongIds.map(id => ({ participant: id, shares: 1 }))` (check `src/lib/shares.ts` for the EVENLY share unit and match what the web form saves), `splitMode: 'EVENLY'`, `isReimbursement: false`, `recurrenceRule: 'NONE'`, `documents: []`, `notes: \`line:${webhookEventId}\``, `kind`. Trip groups are created with `mode: 'TRIP'`, `lineChatId`, THB, and start with only their creator (the handler adds the creator via `ensureParticipant`); others join with `/เข้าร่วม` or by posting an entry.

- [ ] **Step 1: Failing tests**
  - `resolveTarget` for unseen user chat → creates `LineChat{type:'user'}` and a PERSONAL group; second call creates nothing.
  - `resolveTarget` for group chat with `activeTripId` set → returns the trip, `isTrip:true`.
  - `startTrip` when `activeTripId` already set → `'already-active'`, no create.
  - `endTrip` with none → `'none-active'`.
  - `createEntry` INCOME 50000 → `createExpense` called with `amount:-50000, kind:'INCOME', notes:'line:evt1', splitMode:'EVENLY'`.
  - `deleteLastOwnEntry` returns `null` when the participant has no rows; otherwise deletes only the newest row with `paidById === participantId`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Gate → PASS.
- [ ] **Step 5:** Commit `feat(line): prisma-backed LINE store`.

### Task 9: Event handler

**Files:**
- Create: `src/lib/line/handler.ts`
- Test: `src/lib/line/handler.test.ts` (in-memory fake `LineStore`, fake client)

**Interfaces:**
- Consumes: everything above; `webhook.Event` types from `@line/bot-sdk` (`npm i @line/bot-sdk`).
```ts
export interface LineClientLike {
  replyText(replyToken: string, text: string): Promise<void>
  getDisplayName(src: Source): Promise<string>   // profile / group member profile / room member profile; fallback "ไม่ทราบชื่อ"
}
export async function handleEvent(event: webhook.Event, deps: { store: LineStore; client: LineClientLike; baseUrl: string; now: () => Date }): Promise<void>
```
Behaviour: `follow` and `join` → `helpText`. `message` with `text` → `parseMessage`; `ignore` → no reply; `unknown` → help only in 1:1. Entries: require `userId` (else reply `ระบุผู้ส่งไม่ได้`), skip if `hasEventBeenRecorded`, `ensureParticipant` sender; split set = tagged (LINE `mention.mentionees[].userId` → `ensureParticipant` with fetched name; else `findParticipantByName`; unresolved name → reply `ไม่พบ @ชื่อ` and save nothing) plus sender if `mentionSelf`; no tags → all `active` participants of target. Commands per spec §6; `tripStart`/`join`/`leave`/`tripEnd` in 1:1 → reply `ใช้ได้ในแชตกลุ่มเท่านั้น`. `tripEnd` replies `groupSummaryText` of the closed trip. `link` in a group never returns a PERSONAL link (target resolution guarantees this). Other event types → no-op.

- [ ] **Step 1: Failing tests**
  - 1:1 `ข้าว 60` → one entry in PERSONAL group, reply contains `✅ ข้าว 60 ฿`.
  - group `-ที่พัก 3000` with 4 active participants → split 4, reply contains `หาร 4 คน`.
  - group `/ทริป เชียงใหม่` then `-ข้าว 600` → entry lands in trip; `/จบทริป` then `-น้ำ 20` → lands in SHARED group.
  - Review Focus: same `webhookEventId` delivered twice → 1 entry; group text `คุยเล่น 5 คน` → no reply, no entry; `ลบ` with no own entries → reply `ยังไม่มีรายการของคุณ`, nothing deleted; `/จบทริป` with none open → reply `ไม่มีทริปที่เปิดอยู่`; `/ทริป X` while open → reply mentions `/จบทริป`; group message with no `userId` → reply `ระบุผู้ส่งไม่ได้`, no entry; `-ข้าว 600 @ซี` where ซี unknown and no mention userId → reply `ไม่พบ @ซี`, no entry.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Gate → PASS.
- [ ] **Step 5:** Commit `feat(line): webhook event handler`.

### Task 10: Webhook route + real LINE client

**Files:**
- Create: `src/app/api/line/webhook/route.ts`, `src/lib/line/client.ts`
- Test: `src/app/api/line/webhook/route.test.ts`

**Interfaces:**
- Consumes: `handleEvent`, `prismaLineStore`, `env`, `validateSignature` and `messagingApi.MessagingApiClient` from `@line/bot-sdk`.
- Produces: `POST /api/line/webhook`; `createLineClient(accessToken: string): LineClientLike`.

Route: `export const runtime = 'nodejs'`; read raw `await req.text()`; missing env → 503; bad/missing `x-line-signature` → 401; else parse JSON, `await Promise.allSettled(events.map(e => handleEvent(e, deps)))` (log rejections), return 200 `{ok:true}`.

- [ ] **Step 1: Failing tests** (mock `handleEvent` and env): no secret → 503; wrong signature → 401 and `handleEvent` not called; valid HMAC-SHA256 base64 signature over body with 2 events → 200 and `handleEvent` called twice; one handler rejection still → 200.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Gate → PASS; also `npm run build` is **not** required (needs DB at postinstall) — `check-types` covers the route.
- [ ] **Step 5:** Commit `feat(line): webhook route and LINE client`.

### Task 11: Thai setup guide, push, final verification

**Files:**
- Create: `docs/line-setup.th.md` — step-by-step: LINE OA + Messaging API (secret, long-lived token, turn off auto-reply/greeting, enable webhook, allow bot to join groups), Neon project (pooled URL → `POSTGRES_PRISMA_URL`, direct URL → `POSTGRES_URL_NON_POOLING`), Vercel import of `line-spliit` with env vars incl. `BASE_URL`, Webhook URL `https://<domain>/api/line/webhook` + "Verify", usage cheat-sheet (all commands, `-`/`+` rule in groups).
- Modify: `README.md` — link to the guide.

- [ ] **Step 1:** Write guide. **Step 2:** Full gate: `npm test && npm run check-types && npm run lint` → PASS (paste counts).
- [ ] **Step 3:** Commit `docs: Thai LINE setup guide`; `git push -u origin feat/line-bot`.
- [ ] **Step 4:** Report to user: what's done, what they must do (spec §10 items 1–4), and that live LINE behaviour is untested until they deploy.
