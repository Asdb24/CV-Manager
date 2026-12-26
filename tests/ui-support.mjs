import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import {
  React as HarnessReact,
  loadTsxModule,
  mount,
} from "./helpers/react-harness.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function resolveTsTarget(basePath) {
  for (const ext of [
    "",
    ".ts",
    ".tsx",
    ".js",
    ".mjs",
    "/index.tsx",
    "/index.ts",
  ]) {
    const candidate = basePath + ext;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".css")) {
      return {
        url: "data:text/javascript,export default {};",
        shortCircuit: true,
      };
    }
    if (specifier === "@cv/ui") {
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/index.tsx"),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/components/")) {
      const rel = specifier.slice("@cv/ui/components/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/components", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/reference/")) {
      const rel = specifier.slice("@cv/ui/reference/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/reference", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/ui/lib/")) {
      const rel = specifier.slice("@cv/ui/lib/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/ui/src/lib", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (specifier.startsWith("@cv/api-client/")) {
      const rel = specifier.slice("@cv/api-client/".length);
      const target = resolveTsTarget(
        path.join(ROOT, "packages/api-client/src", rel),
      );
      if (target) return { url: target, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentFile = fileURLToPath(context.parentURL);
      if (!parentFile.includes(`${path.sep}node_modules${path.sep}`)) {
        const target = resolveTsTarget(
          path.resolve(path.dirname(parentFile), specifier),
        );
        if (target) return { url: target, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (
      url.startsWith("file:") &&
      (url.endsWith(".tsx") || url.endsWith(".ts"))
    ) {
      const filePath = fileURLToPath(url);
      if (filePath.includes(`${path.sep}node_modules${path.sep}`)) {
        return nextLoad(url, context);
      }
      if (url.endsWith(".tsx")) {
        const source = readFileSync(filePath, "utf8");
        const { outputText } = ts.transpileModule(source, {
          fileName: filePath,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
          },
        });
        return { format: "module", source: outputText, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const {
  SUPPORT_BODY_MAX_CHARS,
  applyMessagePageArrival,
  classifyComposerKeyDown,
  classifySendError,
  filterRecruitersForNewChat,
  formatReferenceDisplay,
  hasNonContiguousLatestGap,
  highestSeq,
  liveAnnouncementForArrival,
  mergeOlderMessages,
  nextFocusTargetAfterDelete,
  reconcileLatestMessages,
  resolveSendOperation,
  resolveSupportThreadActivityStatus,
  scrollTopAfterPrepend,
  senderDisplayName,
  shouldAutoScrollOnArrival,
  validateChatBody,
} = await import("../apps/desktop/src/support/model.ts");
const { reviewHash } =
  await import("../apps/desktop/src/applications/review-route.ts");
const { SupportWorkspaceView } =
  await import("../apps/desktop/src/support/workspace.tsx");
const { createSupportController } =
  await import("../apps/desktop/src/support/controller.ts");
const { blindAlias, setBlindScoring } =
  await import("../apps/desktop/src/applications/blind.ts");
const { UIProvider } = await import("@cv/ui");

function makeMsg(overrides = {}) {
  return {
    id: "m-1",
    seq: 1,
    author_id: "u-staff",
    author_login_name: "recruiter.one",
    author_side: "staff",
    body: "Xin chào quản trị viên",
    created_at: "2026-12-15T09:00:00Z",
    reference: null,
    ...overrides,
  };
}

function makeThread(overrides = {}) {
  return {
    staff_user_id: "u-staff",
    login_name: "recruiter.one",
    active: true,
    created_at: "2026-12-15T08:00:00Z",
    last_seq: 2,
    last_message_at: "2026-12-15T09:05:00Z",
    last_message_preview: "Nhờ xem giúp hồ sơ",
    last_message_side: "staff",
    read_seq: 1,
    unread: 1,
    ...overrides,
  };
}

test("validateChatBody matches server NFC, CRLF->LF, code-point count and Unicode Cc/Cf/Cs exclusions", () => {
  assert.equal(validateChatBody("").reason, "empty");
  assert.equal(validateChatBody("  \r\n \t  ").reason, "empty");

  // CRLF turns to LF and NFD combining mark normalizes to NFC (1 code point).
  const nfc = validateChatBody("  e\u0301\r\ndòng 2\tổn  ");
  assert.equal(nfc.ok, true);
  if (nfc.ok) {
    assert.equal(nfc.text, "é\ndòng 2\tổn");
    assert.equal(nfc.length, 11);
  }

  // Unicode code point limit (2000 astral emoji pass, 2001 fail).
  const maxEmoji = "😀".repeat(SUPPORT_BODY_MAX_CHARS);
  const okMax = validateChatBody(maxEmoji);
  assert.equal(okMax.ok, true);
  assert.equal(okMax.length, SUPPORT_BODY_MAX_CHARS);
  assert.equal(validateChatBody(`${maxEmoji}😀`).reason, "too_long");

  // ZWJ (U+200D) and ZWSP (U+200B) belong to Cf and must be rejected with clear Vietnamese message.
  const zwj = validateChatBody("Gia đình 👨\u200D👩\u200D👧");
  assert.equal(zwj.ok, false);
  if (!zwj.ok) {
    assert.equal(zwj.reason, "forbidden_char");
    assert.match(zwj.message, /emoji|ký tự ẩn/iu);
  }
  const zwsp = validateChatBody("Xin\u200B chào");
  assert.equal(zwsp.ok, false);
  if (!zwsp.ok) assert.equal(zwsp.reason, "forbidden_char");

  // Control characters other than \n and \t are rejected.
  assert.equal(validateChatBody("abc\u0007").reason, "forbidden_char");
  assert.equal(validateChatBody("abc\rdef").reason, "forbidden_char");
  assert.equal(validateChatBody("abc\uD800").reason, "forbidden_char");
});

test("Idempotency-Key stays identical on retry and rotates when content or target changes", () => {
  let counter = 0;
  const makeKey = () => `key-${++counter}`;
  const first = resolveSendOperation(null, "staff-1", "Xin chào", makeKey);
  assert.equal(first.key, "key-1");

  const retry = resolveSendOperation(first, "staff-1", "Xin chào", makeKey);
  assert.equal(retry.key, "key-1");

  const edited = resolveSendOperation(
    retry,
    "staff-1",
    "Xin chào bạn",
    makeKey,
  );
  assert.equal(edited.key, "key-2");

  const switched = resolveSendOperation(
    edited,
    "staff-2",
    "Xin chào bạn",
    makeKey,
  );
  assert.equal(switched.key, "key-3");
});

test("classifySendError handles 404 SUPPORT_MESSAGE_NOT_FOUND retry vs 403/401/503", () => {
  const deleted = classifySendError(404, "SUPPORT_MESSAGE_NOT_FOUND");
  assert.equal(deleted.kind, "deleted_retry");
  assert.equal(deleted.clearIdempotencyKey, true);
  assert.equal(deleted.keepDraft, true);
  assert.equal(
    deleted.message,
    "Tin này đã bị xóa, bấm Gửi để gửi lại như tin mới.",
  );

  const outage = classifySendError(503, null);
  assert.equal(outage.clearIdempotencyKey, false);
  assert.equal(outage.keepDraft, true);
  assert.equal(
    outage.message,
    "Chưa gửi được tin nhắn. Nội dung vẫn còn, hãy gửi lại.",
  );

  const denied = classifySendError(403, "FORBIDDEN");
  assert.equal(denied.kind, "forbidden");
  assert.notEqual(denied.kind, "session_lost");

  const expired = classifySendError(401, "AUTH_DENIED");
  assert.equal(expired.kind, "session_lost");
});

test("senderDisplayName and formatReferenceDisplay render safe fallbacks without inventing fields", () => {
  assert.equal(senderDisplayName("recruiter.minh"), "recruiter.minh");
  assert.equal(senderDisplayName("  "), "Tài khoản chưa đặt tên");

  assert.equal(formatReferenceDisplay(null), null);
  assert.deepEqual(formatReferenceDisplay({ state: "unavailable" }), {
    state: "unavailable",
    text: "Hồ sơ không còn trong phạm vi của bạn",
  });
  assert.deepEqual(
    formatReferenceDisplay(
      {
        state: "visible",
        application_id: "app/1",
        candidate_id: "cand-1",
        candidate_name: null,
        position_title: "Kỹ sư QA",
      },
      (reference) => `Tên trên màn hình: ${String(reference.candidate_name)}`,
    ),
    {
      state: "visible",
      candidateName: "Tên trên màn hình: null",
      positionTitle: "Kỹ sư QA",
      href: `#${reviewHash("app/1")}`,
    },
  );
  assert.equal(
    formatReferenceDisplay(
      {
        state: "visible",
        application_id: "app/1",
        candidate_id: "cand-1",
        candidate_name: "An",
        position_title: "Kỹ sư QA",
      },
      (reference) => reference.candidate_name ?? "",
    )?.href,
    "#review/app%2F1",
  );
});

test("pagination, live reconciliation, auto-scroll, aria-live and focus target work cleanly", () => {
  const older = [
    makeMsg({ id: "m-1", seq: 1 }),
    makeMsg({ id: "m-2", seq: 2 }),
  ];
  const current = [
    makeMsg({ id: "m-2", seq: 2 }),
    makeMsg({ id: "m-3", seq: 3 }),
  ];
  const mergedOlder = mergeOlderMessages(current, older);
  assert.deepEqual(
    mergedOlder.map((m) => m.id),
    ["m-1", "m-2", "m-3"],
  );

  // Live latest refresh appends seq 4, preserves older seq 1 before the tail window (cutoff=2),
  // and removes hard-deleted seq 3 inside the refreshed tail window [seq 2, seq 4].
  const reconciled = reconcileLatestMessages(mergedOlder, {
    has_more: true,
    items: [
      makeMsg({ id: "m-2", seq: 2 }),
      makeMsg({
        id: "m-4",
        seq: 4,
        author_id: "u-admin",
        author_login_name: "admin.1",
        author_side: "admin",
      }),
    ],
  });
  assert.deepEqual(
    reconciled.map((m) => m.seq),
    [1, 2, 4],
  );
  // When !has_more (full thread fits in latest page), even deleted older messages disappear.
  const reconciledFull = reconcileLatestMessages(mergedOlder, {
    has_more: false,
    items: [makeMsg({ id: "m-2", seq: 2 }), makeMsg({ id: "m-4", seq: 4 })],
  });
  assert.deepEqual(
    reconciledFull.map((m) => m.seq),
    [2, 4],
  );
  assert.equal(highestSeq(reconciled), 4);

  // Deleted seq 4 already reflected in current [1,2,3,5]: no false gap reset (#2).
  const currentAfterDelete4 = [
    makeMsg({ id: "m-1", seq: 1 }),
    makeMsg({ id: "m-2", seq: 2 }),
    makeMsg({ id: "m-3", seq: 3 }),
    makeMsg({ id: "m-5", seq: 5 }),
  ];
  const latestAfterDelete4 = {
    has_more: true,
    items: [makeMsg({ id: "m-5", seq: 5 }), makeMsg({ id: "m-6", seq: 6 })],
  };
  assert.equal(
    hasNonContiguousLatestGap(
      currentAfterDelete4,
      latestAfterDelete4.items,
      true,
    ),
    false,
  );
  assert.deepEqual(
    reconcileLatestMessages(currentAfterDelete4, latestAfterDelete4).map(
      (m) => m.seq,
    ),
    [1, 2, 3, 5, 6],
  );
  const arrivalAfterDelete4 = applyMessagePageArrival({
    previousItems: currentAfterDelete4,
    previousMaxSeq: 5,
    page: latestAfterDelete4,
    initial: false,
    viewerUserId: "u-admin",
    isNearBottom: false,
    visibilityState: "visible",
    prevHasNewBelow: false,
  });
  assert.equal(arrivalAfterDelete4.resetCursor, false);
  assert.deepEqual(
    arrivalAfterDelete4.items.map((m) => m.seq),
    [1, 2, 3, 5, 6],
  );

  // Returning to bottom (isNearBottom: true) trims stale olderHead outside latest page so deleted older msgs disappear (Round 2 Old #9).
  const arrivalTrimmedAtBottom = applyMessagePageArrival({
    previousItems: currentAfterDelete4,
    previousMaxSeq: 5,
    page: latestAfterDelete4,
    initial: false,
    viewerUserId: "u-admin",
    isNearBottom: true,
    visibilityState: "visible",
    prevHasNewBelow: false,
  });
  assert.equal(arrivalTrimmedAtBottom.resetCursor, true);
  assert.deepEqual(
    arrivalTrimmedAtBottom.items.map((m) => m.seq),
    [5, 6],
  );

  // Genuine gap (current=[1,2,3], latest=[5,6], has_more=true) resets head AND cursor consistently.
  const genuineCurrent = [
    makeMsg({ id: "m-1", seq: 1 }),
    makeMsg({ id: "m-2", seq: 2 }),
    makeMsg({ id: "m-3", seq: 3 }),
  ];
  const genuinePage = {
    has_more: true,
    items: [makeMsg({ id: "m-5", seq: 5 }), makeMsg({ id: "m-6", seq: 6 })],
  };
  assert.equal(
    hasNonContiguousLatestGap(genuineCurrent, genuinePage.items, true),
    true,
  );
  assert.deepEqual(
    reconcileLatestMessages(genuineCurrent, genuinePage).map((m) => m.seq),
    [5, 6],
  );
  assert.equal(
    applyMessagePageArrival({
      previousItems: genuineCurrent,
      previousMaxSeq: 3,
      page: genuinePage,
      initial: false,
      viewerUserId: "u-admin",
      isNearBottom: true,
      visibilityState: "visible",
      prevHasNewBelow: false,
    }).resetCursor,
    true,
  );

  // Live region speaks only for newly arrived messages from the other party, not own or old history.
  assert.equal(liveAnnouncementForArrival(4, reconciled, "u-staff"), "");
  assert.equal(liveAnnouncementForArrival(3, reconciled, "u-admin"), "");
  assert.equal(
    liveAnnouncementForArrival(3, reconciled, "u-staff"),
    "Tin nhắn mới từ admin.1",
  );

  assert.equal(shouldAutoScrollOnArrival(true, "visible"), true);
  assert.equal(shouldAutoScrollOnArrival(false, "visible"), false);
  assert.equal(shouldAutoScrollOnArrival(true, "hidden"), false);

  // Scrolled up on arrival: does NOT auto-scroll and shows "Có tin mới" flag; bottom+visible clears it.
  const arrivalScrolledUp = applyMessagePageArrival({
    previousItems: [makeMsg({ id: "m-1", seq: 1 })],
    previousMaxSeq: 1,
    page: {
      has_more: false,
      items: [
        makeMsg({ id: "m-1", seq: 1 }),
        makeMsg({
          id: "m-2",
          seq: 2,
          author_id: "u-admin",
          author_login_name: "admin.1",
          author_side: "admin",
        }),
      ],
    },
    initial: false,
    viewerUserId: "u-staff",
    isNearBottom: false,
    visibilityState: "visible",
    prevHasNewBelow: false,
  });
  assert.equal(arrivalScrolledUp.shouldAutoScroll, false);
  assert.equal(arrivalScrolledUp.hasNewBelow, true);
  assert.equal(arrivalScrolledUp.announcement, "Tin nhắn mới từ admin.1");

  const arrivalAtBottom = applyMessagePageArrival({
    previousItems: [makeMsg({ id: "m-1", seq: 1 })],
    previousMaxSeq: 1,
    page: {
      has_more: false,
      items: [
        makeMsg({ id: "m-1", seq: 1 }),
        makeMsg({
          id: "m-2",
          seq: 2,
          author_id: "u-admin",
          author_login_name: "admin.1",
          author_side: "admin",
        }),
      ],
    },
    initial: false,
    viewerUserId: "u-staff",
    isNearBottom: true,
    visibilityState: "visible",
    prevHasNewBelow: true,
  });
  assert.equal(arrivalAtBottom.shouldAutoScroll, true);
  assert.equal(arrivalAtBottom.hasNewBelow, false);

  // Deleting middle focuses next message, deleting last focuses previous, deleting only focuses composer.
  const list = [
    makeMsg({ id: "m-1", seq: 1 }),
    makeMsg({ id: "m-2", seq: 2 }),
    makeMsg({ id: "m-3", seq: 3 }),
  ];
  assert.deepEqual(nextFocusTargetAfterDelete(list, "m-2"), {
    kind: "message",
    id: "m-3",
  });
  assert.deepEqual(nextFocusTargetAfterDelete(list, "m-3"), {
    kind: "message",
    id: "m-2",
  });
  assert.deepEqual(nextFocusTargetAfterDelete([list[0]], "m-1"), {
    kind: "composer",
  });
});

test("IME composition never triggers send on Enter and recruiter picker excludes inactive/admin users", () => {
  assert.equal(
    classifyComposerKeyDown({
      key: "Enter",
      shiftKey: false,
      isComposing: false,
    }),
    "send",
  );
  assert.equal(
    classifyComposerKeyDown({
      key: "Enter",
      shiftKey: true,
      isComposing: false,
    }),
    "newline",
  );
  assert.equal(
    classifyComposerKeyDown({
      key: "Enter",
      shiftKey: false,
      isComposing: true,
    }),
    "ignore",
  );
  assert.equal(
    classifyComposerKeyDown({ key: "Process", shiftKey: false, keyCode: 229 }),
    "ignore",
  );

  const grouped = filterRecruitersForNewChat(
    [
      {
        user_id: "u-admin",
        login_name: "admin",
        role: "admin",
        active: true,
        revision: 1,
      },
      {
        user_id: "u-off",
        login_name: "off",
        role: "recruiter",
        active: false,
        revision: 1,
      },
      {
        user_id: "u-staff",
        login_name: "recruiter.one",
        role: "recruiter",
        active: true,
        revision: 1,
      },
      {
        user_id: "u-new",
        login_name: "recruiter.two",
        role: "recruiter",
        active: true,
        revision: 1,
      },
    ],
    [makeThread({ staff_user_id: "u-staff" })],
  );
  assert.deepEqual(
    grouped.withoutThread.map((u) => u.login_name),
    ["recruiter.two"],
  );
  assert.deepEqual(
    grouped.withThread.map((x) => x.user.login_name),
    ["recruiter.one"],
  );
});

function renderView(props) {
  return renderToStaticMarkup(
    React.createElement(
      UIProvider,
      { appearance: "reference" },
      React.createElement(SupportWorkspaceView, props),
    ),
  );
}

test("SupportWorkspaceView renders recruiter, admin, permissions, focusable disabled Send, and references safely", () => {
  const deniedHtml = renderView({
    accessState: "denied",
    canManage: false,
    canWrite: false,
    canPickNewStaff: false,
    viewerUserId: "u-other",
    activeThreadId: null,
    activePartnerLoginName: null,
    activeThreadStatus: "active",
    blocked: false,
    threads: { status: "idle", items: [] },
    messages: {
      status: "idle",
      error: "",
      items: [],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
  });
  assert.match(deniedHtml, /chưa được cấp quyền/u);
  assert.doesNotMatch(deniedHtml, /<textarea/u);

  const recruiterHtml = renderView({
    accessState: "ready",
    canManage: false,
    canWrite: true,
    canPickNewStaff: false,
    viewerUserId: "u-staff",
    activeThreadId: "u-staff",
    activePartnerLoginName: "Hỗ trợ quản trị viên",
    activeThreadStatus: "active",
    blocked: false,
    threads: { status: "idle", items: [] },
    messages: {
      status: "ready",
      error: "",
      items: [
        makeMsg({
          reference: {
            state: "visible",
            application_id: "app-1",
            candidate_id: "cand-1",
            candidate_name: null,
            position_title: "Chuyên viên Kiểm thử",
          },
        }),
        makeMsg({
          id: "m-2",
          seq: 2,
          author_id: "u-admin",
          author_login_name: "admin.1",
          author_side: "admin",
          reference: { state: "unavailable" },
        }),
      ],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "Tin nhắn mới từ admin.1",
    },
    composer: { draft: "Đang gửi", sending: true, error: "" },
  });
  assert.doesNotMatch(recruiterHtml, /support-threads-pane/u);
  assert.doesNotMatch(recruiterHtml, /Xóa tin/u);
  assert.doesNotMatch(recruiterHtml, /Nhắn cho nhân viên/u);
  assert.match(recruiterHtml, /Không ghi thông tin cá nhân của ứng viên/u);
  assert.match(recruiterHtml, /Ứng viên \(không hiện tên\)/u);
  assert.match(recruiterHtml, /Hồ sơ không còn trong phạm vi của bạn/u);
  assert.match(recruiterHtml, /aria-live="polite"/u);
  assert.match(recruiterHtml, /aria-disabled="true"/u);

  const adminWithPicker = renderView({
    accessState: "ready",
    canManage: true,
    canWrite: true,
    canPickNewStaff: true,
    viewerUserId: "u-admin",
    activeThreadId: "u-staff",
    activePartnerLoginName: "recruiter.one",
    activeThreadStatus: "active",
    blocked: false,
    threads: { status: "ready", items: [makeThread()] },
    messages: {
      status: "ready",
      error: "",
      items: [makeMsg()],
      hasMore: true,
      loadingMore: false,
      hasNewBelow: true,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
    actions: {
      onOpenNewChat: () => {},
      onLoadOlder: () => {},
      onRequestDelete: () => {},
    },
  });
  assert.match(adminWithPicker, /Nhắn cho nhân viên/u);
  assert.match(adminWithPicker, /Nhờ xem giúp hồ sơ/u);
  assert.match(adminWithPicker, /Xóa tin/u);
  assert.match(adminWithPicker, /Xem tin cũ hơn/u);
  assert.match(adminWithPicker, /Có tin mới/u);

  const adminWithoutStaffManage = renderView({
    accessState: "ready",
    canManage: true,
    canWrite: true,
    canPickNewStaff: false,
    viewerUserId: "u-admin",
    activeThreadId: "u-staff",
    activePartnerLoginName: "recruiter.one",
    activeThreadStatus: "active",
    blocked: false,
    threads: { status: "ready", items: [makeThread()] },
    messages: {
      status: "ready",
      error: "",
      items: [makeMsg()],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
    actions: {
      onOpenNewChat: () => {},
    },
  });
  assert.doesNotMatch(adminWithoutStaffManage, /Nhắn cho nhân viên/u);
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("Python whitespace trim and non-contiguous message gap reset cursor", () => {
  const pythonTrimmed = validateChatBody(
    "\u001C\u0085  Nội dung hợp lệ \u001F\u0085",
  );
  assert.equal(pythonTrimmed.ok, true);
  if (pythonTrimmed.ok) {
    assert.equal(pythonTrimmed.text, "Nội dung hợp lệ");
  }
  assert.match(classifySendError(409, null).message, /nội dung khác/u);

  const stale = [
    makeMsg({ id: "m-1", seq: 1 }),
    makeMsg({ id: "m-2", seq: 2 }),
  ];
  const gappedPage = {
    has_more: true,
    next_before: 4,
    items: [makeMsg({ id: "m-4", seq: 4 }), makeMsg({ id: "m-5", seq: 5 })],
  };
  const reconciled = reconcileLatestMessages(stale, gappedPage);
  assert.deepEqual(
    reconciled.map((m) => m.id),
    ["m-4", "m-5"],
  );
  const arrival = applyMessagePageArrival({
    previousItems: stale,
    previousMaxSeq: 2,
    page: gappedPage,
    initial: false,
    viewerUserId: "u-admin",
    isNearBottom: true,
    visibilityState: "visible",
    prevHasNewBelow: false,
  });
  assert.equal(arrival.resetCursor, true);
  assert.deepEqual(
    arrival.items.map((m) => m.id),
    ["m-4", "m-5"],
  );
});

test("createSupportController pins auto-selected thread across reorders, marks read on send, and prevents poll overlap", async () => {
  let visibility = "hidden";
  let nearBottom = true;
  let scrollHeight = 500;
  let threadsResponses = [
    {
      items: [
        makeThread({ staff_user_id: "T1", login_name: "nv.1", last_seq: 2 }),
        makeThread({ staff_user_id: "T2", login_name: "nv.2", last_seq: 1 }),
      ],
    },
    {
      items: [
        makeThread({
          staff_user_id: "T2",
          login_name: "nv.2",
          last_seq: 9,
          unread: 1,
        }),
        makeThread({ staff_user_id: "T1", login_name: "nv.1", last_seq: 2 }),
      ],
    },
  ];
  const calls = {
    listThreads: 0,
    listMessages: [],
    sendMessage: [],
    markRead: [],
  };
  const selectedCalls = [];
  const scrollPlans = [];
  let keyCounter = 0;

  const client = {
    async listThreads() {
      calls.listThreads += 1;
      return threadsResponses.shift() ?? { items: [] };
    },
    async listMessages(staffUserId, options) {
      calls.listMessages.push({ staffUserId, before: options.before ?? null });
      if (options.before != null) {
        scrollHeight = 820;
        return {
          items: [makeMsg({ id: "m-old-1", seq: 1, body: "Tin cũ nhất" })],
          has_more: false,
          next_before: null,
        };
      }
      return {
        items: [
          makeMsg({ id: "m-1", seq: 2, body: "Tin 2" }),
          makeMsg({
            id: "m-2",
            seq: 3,
            author_id: "u-staff",
            body: "Tin chưa đọc",
          }),
        ],
        has_more: true,
        next_before: 2,
      };
    },
    async sendMessage(staffUserId, body, idempotencyKey) {
      calls.sendMessage.push({ staffUserId, body, idempotencyKey });
      return {
        message: makeMsg({
          id: "m-3",
          seq: 4,
          author_id: "u-admin",
          author_login_name: "admin",
          author_side: "admin",
          body,
        }),
      };
    },
    async markRead(staffUserId, throughSeq) {
      calls.markRead.push({ staffUserId, throughSeq });
      return { staff_user_id: staffUserId, read_seq: throughSeq, unread: 0 };
    },
    async deleteMessage() {
      return { deleted: true, message_id: "m-1" };
    },
  };

  let latestState = null;
  const ctrl = createSupportController({
    client,
    newIdempotencyKey: () => `k-${++keyCounter}`,
    getVisibilityState: () => visibility,
    getIsNearBottom: () => nearBottom,
    captureStreamScrollHeight: () => scrollHeight,
    captureStreamScrollTop: () => 200,
    onStateChange: (s) => {
      latestState = s;
    },
    onSelectThread: (id, opts) => {
      selectedCalls.push({ id, replace: Boolean(opts?.replace) });
    },
    onScrollPlan: (plan) => {
      if (plan.kind === "bottom") nearBottom = true;
      scrollPlans.push(plan);
    },
  });

  ctrl.syncContext({
    authority: "auth-1",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: null,
    blocked: false,
  });

  await new Promise((r) => setTimeout(r, 20));
  assert.equal(latestState.activeThreadId, "T1");
  assert.deepEqual(selectedCalls, [{ id: "T1", replace: true }]);
  assert.equal(calls.markRead.length, 0);

  // Reorder threads via pollTick — activeThreadId must stay pinned to T1.
  ctrl.pollTick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(latestState.activeThreadId, "T1");
  assert.ok(
    calls.listMessages.every((c) => c.staffUserId === "T1"),
    "must not reload T2 when background reorder happens",
  );

  // When visible + near bottom, sending while unread-above exists calls markRead.
  visibility = "visible";
  nearBottom = false;
  ctrl.setDraft("Trả lời mới");
  await ctrl.send();
  assert.equal(calls.sendMessage.length, 1);
  assert.equal(calls.markRead.length, 1);
  assert.equal(calls.markRead[0].throughSeq, 3);
  assert.equal(latestState.composer.draft, "");

  // Last page of loadOlder captures height after await and asks to focus oldest newly prepended message.
  await ctrl.loadOlder(true);
  const olderPlan = scrollPlans.find((p) => p.kind === "restore_older");
  assert.equal(olderPlan?.beforeScrollHeight, 820);
  assert.equal(
    olderPlan?.beforeScrollTop,
    200,
    "the offset is captured with the height, just before the page merges",
  );
  assert.equal(olderPlan?.focusMessageId, "m-old-1");
  ctrl.dispose();
});

test("createSupportController handles StrictMode abort recovery, non-overlapping slow polls, idempotency retries, and per-thread drafts/errors", async () => {
  const abortedSignals = [];
  let threadDeferred = createDeferred();
  let msgDeferred = createDeferred();
  let sendDeferred = createDeferred();
  let listThreadsCalls = 0;
  let listMessagesCalls = 0;
  const sentKeys = [];
  let keyCounter = 0;
  let sendBehavior = "ok";

  const strictClient = {
    async listThreads(signal) {
      listThreadsCalls += 1;
      signal.addEventListener("abort", () => abortedSignals.push("threads"));
      return threadDeferred.promise;
    },
    async listMessages(_id, _opts, signal) {
      listMessagesCalls += 1;
      signal.addEventListener("abort", () => abortedSignals.push("messages"));
      return msgDeferred.promise;
    },
    async sendMessage(staffUserId, body, key) {
      sentKeys.push({ staffUserId, body, key });
      if (sendBehavior === "503") {
        throw Object.assign(new Error("down"), { status: 503, code: null });
      }
      if (sendBehavior === "404_missing") {
        throw Object.assign(new Error("gone"), {
          status: 404,
          code: "SUPPORT_MESSAGE_NOT_FOUND",
        });
      }
      return sendDeferred.promise;
    },
    async markRead(id, seq) {
      return { staff_user_id: id, read_seq: seq, unread: 0 };
    },
    async deleteMessage() {
      return { deleted: true, message_id: "m-1" };
    },
  };

  // StrictMode simulated mount 1 -> dispose before resolve -> mount 2 recovers cleanly.
  const ctrl1 = createSupportController({
    client: strictClient,
    onStateChange: () => {},
  });
  ctrl1.syncContext({
    authority: "a1",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  });
  ctrl1.dispose();
  assert.deepEqual(abortedSignals.sort(), ["messages", "threads"]);

  let state = null;
  const ctrl2 = createSupportController({
    client: strictClient,
    newIdempotencyKey: () => `k-${++keyCounter}`,
    onStateChange: (s) => {
      state = s;
    },
  });
  threadDeferred = createDeferred();
  msgDeferred = createDeferred();
  ctrl2.syncContext({
    authority: "a1",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  });
  assert.equal(listThreadsCalls, 2);
  assert.equal(listMessagesCalls, 2);

  threadDeferred.resolve({
    items: [
      makeThread({ staff_user_id: "T1" }),
      makeThread({ staff_user_id: "T2" }),
    ],
  });
  msgDeferred.resolve({
    items: [makeMsg({ id: "m-1", seq: 1 })],
    has_more: false,
    next_before: null,
  });
  await new Promise((r) => setTimeout(r, 20));

  // Slow poll: tick 1 starts, tick 2 arrives before resolve -> does NOT abort or overlap, triggers 1 catch-up rerun after resolve.
  threadDeferred = createDeferred();
  msgDeferred = createDeferred();
  abortedSignals.length = 0;
  ctrl2.pollTick();
  ctrl2.pollTick();
  assert.equal(abortedSignals.length, 0);
  assert.equal(listThreadsCalls, 3);
  assert.equal(listMessagesCalls, 3);

  const nextThreadDeferred = createDeferred();
  const nextMsgDeferred = createDeferred();
  const firstThreads = threadDeferred;
  const firstMsgs = msgDeferred;
  threadDeferred = nextThreadDeferred;
  msgDeferred = nextMsgDeferred;
  firstThreads.resolve({
    items: [
      makeThread({ staff_user_id: "T1" }),
      makeThread({ staff_user_id: "T2" }),
    ],
  });
  firstMsgs.resolve({
    items: [makeMsg({ id: "m-1", seq: 1 })],
    has_more: false,
    next_before: null,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(listThreadsCalls, 4);
  assert.equal(listMessagesCalls, 4);
  nextThreadDeferred.resolve({
    items: [
      makeThread({ staff_user_id: "T1" }),
      makeThread({ staff_user_id: "T2" }),
    ],
  });
  nextMsgDeferred.resolve({
    items: [makeMsg({ id: "m-1", seq: 1 })],
    has_more: false,
    next_before: null,
  });
  await new Promise((r) => setTimeout(r, 20));

  // 503 preserves key; 404 SUPPORT_MESSAGE_NOT_FOUND rotates key; T2 keeps clean composer state.
  ctrl2.setDraft("Nội dung thử");
  sendBehavior = "503";
  await ctrl2.send();
  assert.equal(sentKeys[0].key, "k-1");
  assert.notEqual(state.sendErrorByThread.T1, "");

  ctrl2.syncContext({
    authority: "a1",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T2",
    blocked: false,
  });
  assert.equal(state.composer.error, "");
  assert.equal(state.composer.sending, false);

  ctrl2.syncContext({
    authority: "a1",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  });
  sendBehavior = "404_missing";
  await ctrl2.send();
  assert.equal(sentKeys[1].key, "k-1");
  sendBehavior = "ok";
  sendDeferred = createDeferred();
  const pendingSend = ctrl2.send();
  ctrl2.setDraft("Tin mới đang gõ");
  sendDeferred.resolve({
    message: makeMsg({ id: "m-2", seq: 2, body: "Nội dung thử" }),
  });
  await pendingSend;
  assert.equal(sentKeys[2].key, "k-2");
  assert.equal(state.draftByThread.T1, "Tin mới đang gõ");
  ctrl2.dispose();
});

test("a failed read acknowledgement is retried on the next unchanged message poll", async () => {
  const pageItems = [
    makeMsg({
      id: "m-1",
      seq: 1,
      author_id: "u-staff",
      author_login_name: "nv.1",
      author_side: "staff",
      body: "Tin 1",
    }),
    makeMsg({
      id: "m-2",
      seq: 2,
      author_id: "u-staff",
      author_login_name: "nv.1",
      author_side: "staff",
      body: "Tin 2",
    }),
  ];
  const markReadCalls = [];
  let failNext = true;
  let state = null;
  const client = {
    async listThreads() {
      return {
        items: [
          makeThread({ staff_user_id: "T1", login_name: "nv.1", unread: 2 }),
        ],
      };
    },
    async listMessages() {
      return { items: pageItems, has_more: false, next_before: null };
    },
    async sendMessage() {
      throw new Error("unused");
    },
    async markRead(staffUserId, throughSeq) {
      markReadCalls.push({ staffUserId, throughSeq });
      if (failNext) {
        failNext = false;
        throw Object.assign(new Error("down"), { status: 503, code: null });
      }
      return { staff_user_id: staffUserId, read_seq: throughSeq, unread: 0 };
    },
    async deleteMessage() {
      throw new Error("unused");
    },
  };
  const ctrl = createSupportController({
    client,
    newIdempotencyKey: () => "k",
    getVisibilityState: () => "visible",
    getIsNearBottom: () => true,
    onStateChange: (s) => {
      state = s;
    },
  });
  ctrl.syncContext({
    authority: "a1",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(markReadCalls.length, 1, "the first acknowledgement is sent");

  ctrl.pollTick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(
    markReadCalls.length,
    2,
    "an unchanged poll retries the acknowledgement that failed",
  );
  assert.equal(markReadCalls[1].throughSeq, 2);
  assert.equal(state.threads.items[0].unread, 0);

  ctrl.pollTick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(markReadCalls.length, 2, "nothing is sent once acknowledged");
  ctrl.dispose();
});

test("createSupportController handles pollTick arrival bottom/scrolled-up (#4), single in-flight markRead (#7), and deleteMessage flows", async () => {
  let visibility = "visible";
  let nearBottom = false;
  let keyCounter = 0;
  let unreadChanges = 0;
  let deleteMode = "503";
  let pageItems = [
    makeMsg({
      id: "m-1",
      seq: 1,
      author_id: "u-admin",
      author_login_name: "admin",
      author_side: "admin",
      body: "Tin 1",
    }),
  ];
  const markReadDeferreds = [];
  const markReadCalls = [];
  const deleteCalls = [];
  const scrollPlans = [];
  let state = null;

  const client = {
    async listThreads() {
      return {
        items: [
          makeThread({ staff_user_id: "T1", login_name: "nv.1", unread: 0 }),
        ],
      };
    },
    async listMessages() {
      return { items: pageItems, has_more: false, next_before: null };
    },
    async sendMessage() {
      throw new Error("unused");
    },
    async markRead(staffUserId, throughSeq) {
      markReadCalls.push({ staffUserId, throughSeq });
      const d = createDeferred();
      markReadDeferreds.push(d);
      return d.promise;
    },
    async deleteMessage(messageId, idempotencyKey) {
      deleteCalls.push({ messageId, idempotencyKey });
      if (deleteMode === "503") {
        throw Object.assign(new Error("down"), { status: 503, code: null });
      }
      if (deleteMode === "404") {
        throw Object.assign(new Error("missing"), {
          status: 404,
          code: "SUPPORT_MESSAGE_NOT_FOUND",
        });
      }
      return { deleted: true, message_id: messageId };
    },
  };

  const ctrl = createSupportController({
    client,
    newIdempotencyKey: () => `dk-${++keyCounter}`,
    getVisibilityState: () => visibility,
    getIsNearBottom: () => nearBottom,
    onStateChange: (s) => {
      state = s;
    },
    onUnreadChanged: () => {
      unreadChanges += 1;
    },
    onScrollPlan: (plan) => {
      scrollPlans.push(plan);
    },
  });

  ctrl.syncContext({
    authority: "a1",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(markReadCalls.length, 0);

  // pollTick while scrolled up shows "Có tin mới" + announcement without markRead (#4).
  pageItems = [
    ...pageItems,
    makeMsg({
      id: "m-2",
      seq: 2,
      author_id: "u-staff",
      author_login_name: "nv.1",
      author_side: "staff",
      body: "Tin mới 2",
    }),
  ];
  ctrl.pollTick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.messages.hasNewBelow, true);
  assert.equal(state.messages.announcement, "Tin nhắn mới từ nv.1");
  assert.equal(markReadCalls.length, 0);

  // Two back-to-back handleStreamScroll(true) calls trigger only 1 in-flight markRead (#7).
  nearBottom = true;
  ctrl.handleStreamScroll(true);
  ctrl.handleStreamScroll(true);
  assert.equal(markReadCalls.length, 1);
  assert.equal(markReadCalls[0].throughSeq, 2);
  markReadDeferreds[0].resolve({ staff_user_id: "T1", read_seq: 2, unread: 0 });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.messages.hasNewBelow, false);

  // pollTick while visible + nearBottom auto-scrolls and marks read (#4).
  pageItems = [
    ...pageItems,
    makeMsg({
      id: "m-3",
      seq: 3,
      author_id: "u-staff",
      author_login_name: "nv.1",
      author_side: "staff",
      body: "Tin mới 3",
    }),
  ];
  ctrl.pollTick();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.messages.hasNewBelow, false);
  assert.ok(scrollPlans.some((p) => p.kind === "bottom"));
  assert.equal(markReadCalls.length, 2);
  assert.equal(markReadCalls[1].throughSeq, 3);
  markReadDeferreds[1].resolve({ staff_user_id: "T1", read_seq: 3, unread: 0 });
  await new Promise((r) => setTimeout(r, 20));

  // deleteMessage 503 preserves key & item; retry ok reuses key and removes item; 404 cleans locally.
  const del503 = await ctrl.deleteMessage("T1", "m-2");
  assert.equal(del503.ok, false);
  assert.equal(deleteCalls[0].idempotencyKey, "dk-1");
  assert.equal(
    state.messages.items.some((m) => m.id === "m-2"),
    true,
  );

  deleteMode = "ok";
  const delOk = await ctrl.deleteMessage("T1", "m-2");
  assert.equal(delOk.ok, true);
  assert.equal(deleteCalls[1].idempotencyKey, "dk-1");
  assert.equal(
    state.messages.items.some((m) => m.id === "m-2"),
    false,
  );
  assert.ok(unreadChanges >= 1);

  deleteMode = "404";
  const del404 = await ctrl.deleteMessage("T1", "m-3");
  assert.equal(del404.ok, true);
  assert.equal(deleteCalls[2].idempotencyKey, "dk-2");
  assert.equal(
    state.messages.items.some((m) => m.id === "m-3"),
    false,
  );
  ctrl.dispose();
});

test("createSupportController guards read_seq when gap before sent seq exists (Round 2 New #1) and re-latches on return to #support (#2)", async () => {
  let state = null;
  const markReadCalls = [];
  const selectedCalls = [];
  let msgFetchCount = 0;
  let serverHasGapMsg = false;

  const baseItems = [1, 2, 3, 4].map((seq) =>
    makeMsg({
      id: `m-${seq}`,
      seq,
      author_id: seq % 2 === 0 ? "u-staff" : "u-admin",
      author_login_name: seq % 2 === 0 ? "nv.1" : "admin",
      author_side: seq % 2 === 0 ? "staff" : "admin",
      body: `Tin ${seq}`,
    }),
  );

  const client = {
    async listThreads() {
      return {
        items: [
          makeThread({
            staff_user_id: "T2",
            login_name: "nv.2",
            last_seq: 9,
            unread: 1,
          }),
          makeThread({
            staff_user_id: "T1",
            login_name: "nv.1",
            last_seq: 4,
            unread: 0,
          }),
        ],
      };
    },
    async listMessages(staffUserId) {
      msgFetchCount += 1;
      if (staffUserId === "T2") {
        return {
          items: serverHasGapMsg
            ? [
                ...baseItems,
                makeMsg({
                  id: "m-5",
                  seq: 5,
                  author_id: "u-staff",
                  author_login_name: "nv.2",
                  author_side: "staff",
                  body: "Tin đến ngay trước lúc gửi",
                }),
                makeMsg({
                  id: "m-6",
                  seq: 6,
                  author_id: "u-admin",
                  author_login_name: "admin",
                  author_side: "admin",
                  body: "Tin vừa gửi",
                }),
              ]
            : baseItems,
          has_more: false,
          next_before: null,
        };
      }
      return { items: [], has_more: false, next_before: null };
    },
    async sendMessage() {
      serverHasGapMsg = true;
      return {
        message: makeMsg({
          id: "m-6",
          seq: 6,
          author_id: "u-admin",
          author_login_name: "admin",
          author_side: "admin",
          body: "Tin vừa gửi",
        }),
      };
    },
    async markRead(staffUserId, throughSeq) {
      markReadCalls.push({ staffUserId, throughSeq });
      return { staff_user_id: staffUserId, read_seq: throughSeq, unread: 0 };
    },
    async deleteMessage() {
      return { deleted: true, message_id: "m-1" };
    },
  };

  const ctrl = createSupportController({
    client,
    getVisibilityState: () => "visible",
    getIsNearBottom: () => true,
    onStateChange: (s) => {
      state = s;
    },
    onSelectThread: (id, opts) => {
      selectedCalls.push({ id, replace: Boolean(opts?.replace) });
    },
  });

  // Return to #support (selectedThreadId null after visiting T1) must immediately re-latch top thread T2 (#2).
  ctrl.syncContext({
    authority: "a1",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  ctrl.syncContext({
    authority: "a1",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: null,
    blocked: false,
  });
  assert.equal(state.activeThreadId, "T2");
  assert.deepEqual(selectedCalls, [{ id: "T2", replace: true }]);
  await new Promise((r) => setTimeout(r, 20));
  // T2 loaded [1..4] and marked read up to seq 4.
  assert.deepEqual(markReadCalls, [{ staffUserId: "T2", throughSeq: 4 }]);

  // Now send a message returning seq 6 while seq 5 (from nv.2) has not yet loaded:
  // /read must NOT jump to 6 on send; controller immediately refreshes messages, announces seq 5, then marks read 6.
  const fetchesBeforeSend = msgFetchCount;
  ctrl.setDraft("Tin vừa gửi");
  await ctrl.send();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(markReadCalls[0].throughSeq, 4);
  assert.equal(markReadCalls.length, 2);
  assert.equal(markReadCalls[1].throughSeq, 6);
  assert.ok(msgFetchCount > fetchesBeforeSend);
  assert.equal(state.messages.announcement, "Tin nhắn mới từ nv.2");
  assert.deepEqual(
    state.messages.items.map((m) => m.seq),
    [1, 2, 3, 4, 5, 6],
  );
  ctrl.dispose();
});

test("an older-history page requested before a poll reset the cursor is never merged across the gap", async () => {
  let nearBottom = false;
  let latestCalls = 0;
  const olderCalls = [];
  const pendingOlder = [];
  const msgs = (...seqs) =>
    seqs.map((seq) => makeMsg({ id: `m-${seq}`, seq, body: `Tin ${seq}` }));
  const client = {
    async listThreads() {
      return { items: [makeThread({ staff_user_id: "T1", last_seq: 41 })] };
    },
    async listMessages(_staffUserId, options) {
      if (options.before != null) {
        olderCalls.push(options.before);
        if (olderCalls.length === 1) {
          return { items: msgs(20, 21), has_more: true, next_before: 20 };
        }
        return new Promise((resolve) => pendingOlder.push(resolve));
      }
      latestCalls += 1;
      return latestCalls === 1
        ? { items: msgs(30, 31), has_more: true, next_before: 30 }
        : { items: msgs(40, 41), has_more: true, next_before: 40 };
    },
    async markRead(staffUserId, throughSeq) {
      return { staff_user_id: staffUserId, read_seq: throughSeq, unread: 0 };
    },
  };
  let state = null;
  const ctrl = createSupportController({
    client,
    getVisibilityState: () => "hidden",
    getIsNearBottom: () => nearBottom,
    onStateChange: (s) => {
      state = s;
    },
  });
  ctrl.syncContext({
    authority: "auth-gap",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  nearBottom = false;
  await ctrl.loadOlder(false);
  assert.deepEqual(
    state.messages.items.map((m) => m.seq),
    [20, 21, 30, 31],
  );
  assert.equal(state.nextBefore, 20);

  // The user asks for more history, then returns to the bottom; a poll trims
  // the history to the latest page and resets the cursor before it answers.
  const older = ctrl.loadOlder(false);
  nearBottom = true;
  ctrl.pollTick();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    state.messages.items.map((m) => m.seq),
    [40, 41],
  );
  assert.equal(state.nextBefore, 40);

  pendingOlder.shift()({
    items: msgs(10, 11),
    has_more: true,
    next_before: 10,
  });
  await older;
  assert.deepEqual(
    state.messages.items.map((m) => m.seq),
    [40, 41],
    "the old page must not be merged across the hidden gap",
  );
  assert.equal(state.nextBefore, 40);
  assert.equal(state.messages.loadingMore, false);

  // The next request for history continues from the new cursor.
  void ctrl.loadOlder(false);
  assert.equal(olderCalls.at(-1), 40);
  ctrl.dispose();
});

test("a poll that keeps the history cursor leaves an older page in flight loading", async () => {
  let latestCalls = 0;
  const olderCalls = [];
  const pendingOlder = [];
  const msgs = (...seqs) =>
    seqs.map((seq) => makeMsg({ id: `m-${seq}`, seq, body: `Tin ${seq}` }));
  const client = {
    async listThreads() {
      return { items: [makeThread({ staff_user_id: "T1", last_seq: 32 })] };
    },
    async listMessages(_staffUserId, options) {
      if (options.before != null) {
        olderCalls.push(options.before);
        return new Promise((resolve) => pendingOlder.push(resolve));
      }
      latestCalls += 1;
      return latestCalls === 1
        ? { items: msgs(30, 31), has_more: true, next_before: 30 }
        : { items: msgs(30, 31, 32), has_more: true, next_before: 30 };
    },
    async markRead(staffUserId, throughSeq) {
      return { staff_user_id: staffUserId, read_seq: throughSeq, unread: 0 };
    },
  };
  let state = null;
  const ctrl = createSupportController({
    client,
    getVisibilityState: () => "hidden",
    getIsNearBottom: () => false,
    onStateChange: (s) => {
      state = s;
    },
  });
  ctrl.syncContext({
    authority: "auth-keep",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));

  const older = ctrl.loadOlder(false);
  assert.equal(state.messages.loadingMore, true);
  ctrl.pollTick();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    state.messages.items.map((m) => m.seq),
    [30, 31, 32],
  );
  assert.equal(state.nextBefore, 30, "the poll kept the history cursor");
  assert.equal(
    state.messages.loadingMore,
    true,
    "the older page is still in flight",
  );

  // Asking again while it loads neither cancels nor repeats the request.
  void ctrl.loadOlder(false);
  assert.deepEqual(olderCalls, [30]);

  pendingOlder.shift()({
    items: msgs(20, 21),
    has_more: true,
    next_before: 20,
  });
  await older;
  assert.deepEqual(
    state.messages.items.map((m) => m.seq),
    [20, 21, 30, 31, 32],
  );
  assert.equal(state.nextBefore, 20);
  assert.equal(state.messages.loadingMore, false);
  ctrl.dispose();
});

function supportCtx(authority) {
  return {
    authority,
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  };
}

test("a latest-message poll read before a send or delete never undoes it", async () => {
  const msgs = (...seqs) =>
    seqs.map((seq) => makeMsg({ id: `m-${seq}`, seq, body: `Tin ${seq}` }));
  const pendingLatest = [];
  let latestCalls = 0;
  let server = msgs(1, 2);
  const client = {
    async listThreads() {
      return { items: [makeThread({ staff_user_id: "T1", last_seq: 2 })] };
    },
    async listMessages() {
      latestCalls += 1;
      if (latestCalls === 1) {
        return { items: server, has_more: false, next_before: null };
      }
      return new Promise((resolve) => pendingLatest.push(resolve));
    },
    async sendMessage(_staffUserId, body) {
      const sent = makeMsg({
        id: "m-3",
        seq: 3,
        author_id: "u-admin",
        author_login_name: "admin",
        author_side: "admin",
        body,
      });
      server = [...server, sent];
      return { message: sent };
    },
    async deleteMessage(messageId) {
      server = server.filter((m) => m.id !== messageId);
      return { message_id: messageId, deleted: true };
    },
    async markRead(staffUserId, throughSeq) {
      return { staff_user_id: staffUserId, read_seq: throughSeq, unread: 0 };
    },
  };
  const states = [];
  const ctrl = createSupportController({
    client,
    getVisibilityState: () => "hidden",
    getIsNearBottom: () => true,
    onStateChange: (s) => states.push(s),
  });
  ctrl.syncContext(supportCtx("auth-mut"));
  await new Promise((r) => setTimeout(r, 20));
  const seqs = () => states.at(-1).messages.items.map((m) => m.seq);
  assert.deepEqual(seqs(), [1, 2]);

  // A poll reads the thread, then the send commits before the poll returns.
  ctrl.pollTick();
  ctrl.setDraft("Tin mới");
  await ctrl.send();
  assert.deepEqual(seqs(), [1, 2, 3]);
  assert.equal(states.at(-1).composer.draft, "");
  let mark = states.length;
  pendingLatest.shift()({
    items: msgs(1, 2),
    has_more: false,
    next_before: null,
  });
  await new Promise((r) => setTimeout(r, 20));
  for (const s of states.slice(mark)) {
    assert.equal(
      s.messages.items.some((m) => m.id === "m-3"),
      true,
      "the stale poll must never hide the message just sent",
    );
  }
  assert.equal(pendingLatest.length, 1, "the poll reads the thread again");
  pendingLatest.shift()({ items: server, has_more: false, next_before: null });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(seqs(), [1, 2, 3]);

  // Same for a delete: a page read before it must not bring the message back.
  ctrl.pollTick();
  const result = await ctrl.deleteMessage("T1", "m-2");
  assert.equal(result.ok, true);
  assert.deepEqual(seqs(), [1, 3]);
  mark = states.length;
  pendingLatest.shift()({
    items: msgs(1, 2, 3),
    has_more: false,
    next_before: null,
  });
  await new Promise((r) => setTimeout(r, 20));
  for (const s of states.slice(mark)) {
    assert.equal(
      s.messages.items.some((m) => m.id === "m-2"),
      false,
      "the stale poll must never restore the deleted message",
    );
  }
  assert.equal(pendingLatest.length, 1);
  pendingLatest.shift()({ items: server, has_more: false, next_before: null });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(seqs(), [1, 3]);
  ctrl.dispose();
});

test("a thread-list poll read before a mark-read never brings the unread count back", async () => {
  const pendingThreads = [];
  const pendingRead = [];
  let threadCalls = 0;
  let serverUnread = 1;
  const thread = () =>
    makeThread({
      staff_user_id: "T1",
      last_seq: 2,
      read_seq: serverUnread ? 1 : 2,
      unread: serverUnread,
    });
  const client = {
    async listThreads() {
      threadCalls += 1;
      if (threadCalls === 1) return { items: [thread()] };
      return new Promise((resolve) => pendingThreads.push(resolve));
    },
    async listMessages() {
      return {
        items: [makeMsg({ id: "m-1", seq: 1 }), makeMsg({ id: "m-2", seq: 2 })],
        has_more: false,
        next_before: null,
      };
    },
    async markRead(staffUserId, throughSeq) {
      return new Promise((resolve) =>
        pendingRead.push(() => {
          serverUnread = 0;
          resolve({
            staff_user_id: staffUserId,
            read_seq: throughSeq,
            unread: 0,
          });
        }),
      );
    },
  };
  const states = [];
  const ctrl = createSupportController({
    client,
    getVisibilityState: () => "visible",
    getIsNearBottom: () => true,
    onStateChange: (s) => states.push(s),
  });
  ctrl.syncContext(supportCtx("auth-read"));
  await new Promise((r) => setTimeout(r, 20));
  const unread = () => states.at(-1).threads.items[0].unread;
  assert.equal(unread(), 1);
  assert.equal(pendingRead.length, 1, "opening the thread marks it read");

  // A thread poll reads the list, then the mark-read commits first.
  const staleList = { items: [thread()] };
  ctrl.pollTick();
  pendingRead.shift()();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(unread(), 0);
  const mark = states.length;
  pendingThreads.shift()(staleList);
  await new Promise((r) => setTimeout(r, 20));
  for (const s of states.slice(mark)) {
    assert.equal(s.threads.items[0].unread, 0);
  }
  assert.equal(pendingThreads.length, 1, "the list is read again");
  pendingThreads.shift()({ items: [thread()] });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(unread(), 0);
  ctrl.dispose();
});

test("a foreground thread-list read dropped for a mark-read reads again in the foreground and shows a failure", async () => {
  const pendingThreads = [];
  const pendingRead = [];
  let threadCalls = 0;
  let serverUnread = 1;
  const thread = () =>
    makeThread({
      staff_user_id: "T1",
      last_seq: 2,
      read_seq: serverUnread ? 1 : 2,
      unread: serverUnread,
    });
  const client = {
    async listThreads() {
      threadCalls += 1;
      if (threadCalls === 1) return { items: [thread()] };
      return new Promise((resolve, reject) =>
        pendingThreads.push({ resolve, reject }),
      );
    },
    async listMessages() {
      return {
        items: [makeMsg({ id: "m-1", seq: 1 }), makeMsg({ id: "m-2", seq: 2 })],
        has_more: false,
        next_before: null,
      };
    },
    async markRead(staffUserId, throughSeq) {
      return new Promise((resolve) =>
        pendingRead.push(() => {
          serverUnread = 0;
          resolve({
            staff_user_id: staffUserId,
            read_seq: throughSeq,
            unread: 0,
          });
        }),
      );
    },
  };
  const states = [];
  const ctrl = createSupportController({
    client,
    getVisibilityState: () => "visible",
    getIsNearBottom: () => true,
    onStateChange: (s) => states.push(s),
  });
  ctrl.syncContext(supportCtx("auth-fg-threads"));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(states.at(-1).threads.items.length, 1);
  assert.equal(pendingRead.length, 1, "opening the thread marks it read");

  // A foreground list read starts, then the mark-read commits first.
  const staleList = { items: [thread()] };
  const load = ctrl.loadThreads(false);
  pendingRead.shift()();
  await new Promise((r) => setTimeout(r, 20));
  pendingThreads.shift().resolve(staleList);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(states.at(-1).threads.items[0].unread, 0);
  assert.equal(pendingThreads.length, 1, "the list is read again");

  // The second read is still the foreground one: its failure is shown even
  // though the list already has items.
  pendingThreads.shift().reject(new Error("mạng lỗi"));
  await load;
  assert.equal(states.at(-1).threads.status, "error");
  ctrl.dispose();
});

test("prepending older messages keeps the reader's offset plus the added height", () => {
  assert.equal(
    scrollTopAfterPrepend(200, 800, 1800),
    1200,
    "200 px into the stream, 1,000 px prepended: 1,200 px",
  );
  assert.equal(scrollTopAfterPrepend(0, 800, 1800), 1000);
  assert.equal(scrollTopAfterPrepend(null, 800, 1800), 1000);
  assert.equal(scrollTopAfterPrepend(50, 900, 800), 0);
});

test("a message sent past unloaded history acknowledges only the history read without a break", async () => {
  let latestCalls = 0;
  let releaseRefresh = null;
  const reads = [];
  const msgs = (from, to) =>
    Array.from({ length: to - from + 1 }, (_, i) =>
      makeMsg({
        id: `m-${from + i}`,
        seq: from + i,
        author_id: "u-staff",
        author_login_name: "nv.1",
        author_side: "staff",
        body: `Tin ${from + i}`,
      }),
    );
  const client = {
    async listThreads() {
      return { items: [makeThread({ staff_user_id: "T1", last_seq: 50 })] };
    },
    async listMessages(_staffUserId, options) {
      if (options.before != null) {
        return { items: [], has_more: false, next_before: null };
      }
      latestCalls += 1;
      if (latestCalls === 1) {
        return { items: msgs(1, 50), has_more: false, next_before: null };
      }
      return new Promise((resolve) => {
        releaseRefresh = resolve;
      });
    },
    async sendMessage() {
      return {
        message: makeMsg({ id: "m-151", seq: 151, body: "Tin vừa gửi" }),
      };
    },
    async markRead(staffUserId, throughSeq) {
      reads.push(throughSeq);
      return { staff_user_id: staffUserId, read_seq: throughSeq, unread: 0 };
    },
  };
  const ctrl = createSupportController({
    client,
    getVisibilityState: () => "visible",
    getIsNearBottom: () => true,
    onStateChange: () => {},
  });
  ctrl.syncContext({
    authority: "auth-sent-gap-read",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(reads, [50]);

  // 51-150 arrive unseen; sending 151 asks for the latest page. Before it
  // answers, the scroll after sending and a visible tab ask to mark read.
  ctrl.setDraft("Tin vừa gửi");
  await ctrl.send();
  assert.ok(releaseRefresh, "sending past a gap asks for the latest page");
  ctrl.handleStreamScroll(true);
  ctrl.handleVisibilityVisible();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    reads,
    [50],
    "51-150 were never shown, so nothing past 50 is acknowledged",
  );

  releaseRefresh({ items: msgs(102, 151), has_more: true, next_before: 102 });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(
    reads,
    [50, 151],
    "the latest page, once shown at the bottom, is acknowledged",
  );
  ctrl.dispose();
});

test("a message sent past unloaded history never hides that history once the user scrolls up", async () => {
  let nearBottom = true;
  let latestCalls = 0;
  let releaseRefresh = null;
  const msgs = (from, to) =>
    Array.from({ length: to - from + 1 }, (_, i) =>
      makeMsg({ id: `m-${from + i}`, seq: from + i, body: `Tin ${from + i}` }),
    );
  const client = {
    async listThreads() {
      return { items: [makeThread({ staff_user_id: "T1", last_seq: 50 })] };
    },
    async listMessages(_staffUserId, options) {
      if (options.before != null) {
        return { items: [], has_more: false, next_before: null };
      }
      latestCalls += 1;
      if (latestCalls === 1) {
        return { items: msgs(1, 50), has_more: false, next_before: null };
      }
      return new Promise((resolve) => {
        releaseRefresh = resolve;
      });
    },
    async sendMessage() {
      return {
        message: makeMsg({ id: "m-151", seq: 151, body: "Tin vừa gửi" }),
      };
    },
    async markRead(staffUserId, throughSeq) {
      return { staff_user_id: staffUserId, read_seq: throughSeq, unread: 0 };
    },
  };
  let state = null;
  const ctrl = createSupportController({
    client,
    getVisibilityState: () => "visible",
    getIsNearBottom: () => nearBottom,
    onStateChange: (s) => {
      state = s;
    },
  });
  ctrl.syncContext({
    authority: "auth-sent-gap",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T1",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(state.messages.items.length, 50);
  assert.equal(state.messages.hasMore, false);

  // Messages 51-150 arrive unseen; sending 151 shows 1-50 plus 151 and asks
  // for the latest page. The user scrolls up before that page answers.
  ctrl.setDraft("Tin vừa gửi");
  await ctrl.send();
  assert.deepEqual(state.messages.items.map((m) => m.seq).slice(-2), [50, 151]);
  assert.ok(releaseRefresh, "sending past a gap asks for the latest page");
  nearBottom = false;
  releaseRefresh({ items: msgs(102, 151), has_more: true, next_before: 102 });
  await new Promise((r) => setTimeout(r, 20));

  const seqs = state.messages.items.map((m) => m.seq);
  assert.ok(
    !seqs.includes(50),
    "1-50 must not be joined to 102-151 as if 51-101 did not exist",
  );
  assert.deepEqual(
    seqs,
    msgs(102, 151).map((m) => m.seq),
  );
  assert.equal(state.messages.hasMore, true);
  assert.equal(state.nextBefore, 102);
  ctrl.dispose();
});

test("gap detection measures the history read without a break, not a sent message appended past it", () => {
  const range = (from, to) =>
    Array.from({ length: to - from + 1 }, (_, i) =>
      makeMsg({ id: `m-${from + i}`, seq: from + i }),
    );
  const shown = [...range(1, 50), makeMsg({ id: "m-151", seq: 151 })];
  const page = { has_more: true, items: range(102, 151) };
  assert.equal(hasNonContiguousLatestGap(shown, page.items, true, 50), true);
  assert.deepEqual(
    reconcileLatestMessages(shown, page, { historyMaxSeq: 50 }).map(
      (m) => m.seq,
    ),
    range(102, 151).map((m) => m.seq),
  );
  const arrival = applyMessagePageArrival({
    previousItems: shown,
    previousMaxSeq: 50,
    page,
    initial: false,
    viewerUserId: "u-admin",
    isNearBottom: false,
    visibilityState: "visible",
    prevHasNewBelow: false,
    historyMaxSeq: 50,
  });
  assert.equal(arrival.resetCursor, true);
  assert.equal(arrival.items[0].seq, 102);

  // A thread shown empty before the send has no history to join either:
  // the page's cursor must take over so older messages stay reachable.
  const sentIntoEmpty = [makeMsg({ id: "m-101", seq: 101 })];
  const emptyPage = { has_more: true, items: range(52, 101) };
  assert.equal(
    hasNonContiguousLatestGap(sentIntoEmpty, emptyPage.items, true, 0),
    true,
  );
  assert.equal(hasNonContiguousLatestGap([], emptyPage.items, true), true);
});

test("SupportWorkspaceView masks candidate names on application reference links while blind scoring is ON", () => {
  const props = {
    accessState: "ready",
    canManage: false,
    canWrite: true,
    canPickNewStaff: false,
    viewerUserId: "u-staff",
    activeThreadId: "u-staff",
    activePartnerLoginName: "Hỗ trợ quản trị viên",
    activeThreadStatus: "active",
    blocked: false,
    threads: { status: "idle", items: [] },
    messages: {
      status: "ready",
      error: "",
      items: [
        makeMsg({
          reference: {
            state: "visible",
            application_id: "app-blind-ref-1",
            candidate_id: "cand-1",
            candidate_name: "Nguyễn Minh Anh (giả định)",
            position_title: "Kỹ sư QA",
          },
        }),
      ],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
  };
  try {
    setBlindScoring(true);
    const blindHtml = renderView(props);
    assert.ok(blindHtml.includes(blindAlias("app-blind-ref-1")));
    assert.ok(blindHtml.includes("Kỹ sư QA"));
    assert.equal(blindHtml.includes("Nguyễn Minh Anh"), false);

    setBlindScoring(false);
    const openHtml = renderView(props);
    assert.ok(openHtml.includes("Nguyễn Minh Anh (giả định)"));
  } finally {
    setBlindScoring(false);
  }
});

test("V22-UI / R21: resolveSupportThreadActivityStatus and SupportController require confirmed activity via thread summary or ready empty-thread read", async () => {
  assert.equal(
    resolveSupportThreadActivityStatus({
      canManage: false,
      activeThreadId: "u-recruiter",
      activeSummary: null,
      threadsStatus: "idle",
      messagesStatus: "idle",
    }),
    "active",
  );
  assert.equal(
    resolveSupportThreadActivityStatus({
      canManage: true,
      activeThreadId: null,
      activeSummary: null,
      threadsStatus: "ready",
      messagesStatus: "ready",
    }),
    "unknown",
  );
  assert.equal(
    resolveSupportThreadActivityStatus({
      canManage: true,
      activeThreadId: "u-lan",
      activeSummary: null,
      threadsStatus: "ready",
      messagesStatus: "ready",
    }),
    "active",
  );
  for (const messagesStatus of ["idle", "loading", "error"]) {
    assert.equal(
      resolveSupportThreadActivityStatus({
        canManage: true,
        activeThreadId: "u-lan",
        activeSummary: null,
        threadsStatus: "ready",
        messagesStatus,
      }),
      "unknown",
      `must stay unknown when messagesStatus is ${messagesStatus}`,
    );
  }
  for (const threadsStatus of ["idle", "loading", "error"]) {
    assert.equal(
      resolveSupportThreadActivityStatus({
        canManage: true,
        activeThreadId: "u-lan",
        activeSummary: null,
        threadsStatus,
        messagesStatus: "ready",
      }),
      "unknown",
      `must stay unknown when threadsStatus is ${threadsStatus}`,
    );
  }
  assert.equal(
    resolveSupportThreadActivityStatus({
      canManage: true,
      activeThreadId: "u-active",
      activeSummary: { active: true },
      threadsStatus: "ready",
      messagesStatus: "loading",
    }),
    "active",
  );
  assert.equal(
    resolveSupportThreadActivityStatus({
      canManage: true,
      activeThreadId: "u-off",
      activeSummary: { active: false },
      threadsStatus: "ready",
      messagesStatus: "ready",
    }),
    "inactive",
  );

  const sent = [];
  const threadsDeferred = createDeferred();
  const pickedMessagesDeferred = createDeferred();
  let failThreads = false;
  const client = {
    async listThreads() {
      if (failThreads) {
        throw Object.assign(new Error("down"), { status: 503, code: null });
      }
      return threadsDeferred.promise;
    },
    async listMessages(staffUserId) {
      if (staffUserId === "T-missing") {
        throw Object.assign(new Error("not found"), {
          status: 404,
          code: "SUPPORT_THREAD_NOT_FOUND",
        });
      }
      if (staffUserId === "T-picked") {
        return pickedMessagesDeferred.promise;
      }
      return { items: [], has_more: false, next_before: null };
    },
    async sendMessage(staffUserId, body, idempotencyKey) {
      sent.push({ staffUserId, body, idempotencyKey });
      return {
        message: makeMsg({
          id: `m-v22-${sent.length}`,
          seq: sent.length,
          author_id: "u-admin",
          author_login_name: "admin",
          author_side: "admin",
          body,
        }),
      };
    },
    async markRead(staffUserId, throughSeq) {
      return { staff_user_id: staffUserId, read_seq: throughSeq, unread: 0 };
    },
    async deleteMessage() {
      return { deleted: true, message_id: "m-1" };
    },
  };

  // 1. Admin opens #support/T-new while threads are still loading (even after messages resolve) -> send() does nothing.
  const ctrl = createSupportController({
    client,
    onStateChange: () => {},
  });
  ctrl.syncContext({
    authority: "auth-v22",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T-new",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  ctrl.setDraft("Tin gửi khi chưa biết trạng thái");
  await ctrl.send();
  assert.equal(
    sent.length,
    0,
    "must not send while thread list is still loading",
  );

  // 2. Threads load without T-new while its messages are ready -> server confirmed active, so send() succeeds.
  threadsDeferred.resolve({
    items: [
      makeThread({ staff_user_id: "T-inactive", active: false }),
      makeThread({ staff_user_id: "T-active", active: true }),
    ],
  });
  await new Promise((r) => setTimeout(r, 20));
  await ctrl.send();
  assert.equal(
    sent.length,
    1,
    "unlisted thread with ready threads and ready messages is confirmed active",
  );
  assert.equal(sent[0].staffUserId, "T-new");

  // 3. Unlisted thread whose messages return 404 (inactive/unknown user with no thread) -> send() stays blocked.
  ctrl.syncContext({
    authority: "auth-v22",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T-missing",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  ctrl.setDraft("Tin gửi tới tài khoản không hợp lệ");
  await ctrl.send();
  assert.equal(
    sent.length,
    1,
    "must not send when messages failed to load for an unlisted thread",
  );

  // 4. Known inactive thread -> send() stays blocked even though reading its existing history succeeds.
  ctrl.syncContext({
    authority: "auth-v22",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T-inactive",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  ctrl.setDraft("Tin gửi tới tài khoản đã ngừng");
  await ctrl.send();
  assert.equal(sent.length, 1, "must not send to an inactive thread");

  // 5. Unlisted active recruiter T-picked: blocked while messages are loading, allowed once messages are ready.
  ctrl.syncContext({
    authority: "auth-v22",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T-picked",
    blocked: false,
  });
  ctrl.setDraft("Tin mở đầu cho nhân viên mới");
  await ctrl.send();
  assert.equal(
    sent.length,
    1,
    "must not send to an unlisted thread while its messages are still loading",
  );
  pickedMessagesDeferred.resolve({
    items: [],
    has_more: false,
    next_before: null,
  });
  await new Promise((r) => setTimeout(r, 20));
  await ctrl.send();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].staffUserId, "T-picked");

  // 6. Known active thread in threads.items -> send() works.
  ctrl.syncContext({
    authority: "auth-v22",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T-active",
    blocked: false,
  });
  ctrl.setDraft("Tin gửi tài khoản đang hoạt động");
  await ctrl.send();
  assert.equal(sent.length, 3);
  assert.equal(sent[2].staffUserId, "T-active");
  ctrl.dispose();

  // 7. Thread list load failure -> admin send() stays blocked even if messages are ready.
  failThreads = true;
  const ctrlErr = createSupportController({
    client,
    onStateChange: () => {},
  });
  ctrlErr.syncContext({
    authority: "auth-v22-err",
    viewerUserId: "u-admin",
    accessState: "ready",
    canManage: true,
    canRead: true,
    canWrite: true,
    selectedThreadId: "T-err",
    blocked: false,
  });
  await new Promise((r) => setTimeout(r, 20));
  ctrlErr.setDraft("Tin gửi khi danh sách lỗi");
  await ctrlErr.send();
  assert.equal(sent.length, 3, "must not send when thread list failed to load");
  ctrlErr.dispose();

  // 8. Recruiter (canManage: false) does not require threads.items to send.
  const ctrlRecruiter = createSupportController({
    client,
    onStateChange: () => {},
  });
  ctrlRecruiter.syncContext({
    authority: "auth-v22-recruiter",
    viewerUserId: "u-recruiter",
    accessState: "ready",
    canManage: false,
    canRead: true,
    canWrite: true,
    selectedThreadId: null,
    blocked: false,
  });
  ctrlRecruiter.setDraft("Nhân viên gửi hỗ trợ");
  await ctrlRecruiter.send();
  assert.equal(sent.length, 4);
  assert.equal(sent[3].staffUserId, "u-recruiter");
  ctrlRecruiter.dispose();
});

test("V22-UI: SupportWorkspaceView keeps composer closed when activeThreadStatus is unknown without falsely marking account inactive", () => {
  const loadingUnknownHtml = renderView({
    accessState: "ready",
    canManage: true,
    canWrite: true,
    canPickNewStaff: true,
    viewerUserId: "u-admin",
    activeThreadId: "u-direct",
    activePartnerLoginName: null,
    activeThreadStatus: "unknown",
    blocked: false,
    threads: { status: "loading", items: [] },
    messages: {
      status: "ready",
      error: "",
      items: [],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
  });
  assert.doesNotMatch(
    loadingUnknownHtml,
    /<textarea/u,
    "must not render composer textarea while active status is unknown",
  );
  assert.match(loadingUnknownHtml, /Đang xác nhận trạng thái tài khoản/u);
  assert.doesNotMatch(
    loadingUnknownHtml,
    /đã ngừng hoạt động/u,
    "must not falsely label unknown account as deactivated",
  );

  const errorUnknownHtml = renderView({
    accessState: "ready",
    canManage: true,
    canWrite: true,
    canPickNewStaff: true,
    viewerUserId: "u-admin",
    activeThreadId: "u-direct",
    activePartnerLoginName: null,
    activeThreadStatus: "unknown",
    blocked: false,
    threads: { status: "error", items: [] },
    messages: {
      status: "ready",
      error: "",
      items: [],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
    actions: { onRetryThreads: () => {} },
  });
  assert.doesNotMatch(errorUnknownHtml, /<textarea/u);
  assert.match(errorUnknownHtml, /Chưa xác nhận được tài khoản còn hoạt động/u);
  assert.doesNotMatch(errorUnknownHtml, /đã ngừng hoạt động/u);
  assert.match(errorUnknownHtml, /Tải lại danh sách/u);

  const loadingMessagesUnknownHtml = renderView({
    accessState: "ready",
    canManage: true,
    canWrite: true,
    canPickNewStaff: true,
    viewerUserId: "u-admin",
    activeThreadId: "u-lan",
    activePartnerLoginName: null,
    activeThreadStatus: "unknown",
    blocked: false,
    threads: { status: "ready", items: [] },
    messages: {
      status: "loading",
      error: "",
      items: [],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
  });
  assert.doesNotMatch(loadingMessagesUnknownHtml, /<textarea/u);
  assert.match(
    loadingMessagesUnknownHtml,
    /Đang xác nhận trạng thái tài khoản/u,
  );
  assert.doesNotMatch(
    loadingMessagesUnknownHtml,
    /Chưa xác nhận được tài khoản còn hoạt động/u,
  );

  const errorMessagesUnknownHtml = renderView({
    accessState: "ready",
    canManage: true,
    canWrite: true,
    canPickNewStaff: true,
    viewerUserId: "u-admin",
    activeThreadId: "u-missing",
    activePartnerLoginName: null,
    activeThreadStatus: "unknown",
    blocked: false,
    threads: { status: "ready", items: [] },
    messages: {
      status: "error",
      error: "Không tìm thấy cuộc trò chuyện hoặc tài khoản không hợp lệ.",
      items: [],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
  });
  assert.doesNotMatch(errorMessagesUnknownHtml, /<textarea/u);
  assert.match(
    errorMessagesUnknownHtml,
    /Chưa xác nhận được tài khoản còn hoạt động/u,
  );

  const inactiveHtml = renderView({
    accessState: "ready",
    canManage: true,
    canWrite: true,
    canPickNewStaff: true,
    viewerUserId: "u-admin",
    activeThreadId: "u-off",
    activePartnerLoginName: "recruiter.off",
    activeThreadStatus: "inactive",
    blocked: false,
    threads: {
      status: "ready",
      items: [makeThread({ staff_user_id: "u-off", active: false })],
    },
    messages: {
      status: "ready",
      error: "",
      items: [],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
  });
  assert.match(inactiveHtml, /Tài khoản đã ngừng hoạt động/u);
  assert.match(inactiveHtml, /readonly/iu);
});

test("L14: SupportPickerDialog shows display_name alongside login_name when set and falls back cleanly to login_name", () => {
  const { SupportPickerDialog } = loadTsxModule(
    "apps/desktop/src/support/dialogs.tsx",
  );
  const picked = [];
  const noop = () => {};
  const view = mount(SupportPickerDialog, {
    open: true,
    status: "ready",
    withoutThread: [
      {
        user_id: "u-lan",
        login_name: "lan.nguyen",
        display_name: "Nguyễn Minh Lan",
        role: "recruiter",
        active: true,
        revision: 1,
      },
      {
        user_id: "u-two",
        login_name: "recruiter.two",
        display_name: null,
        role: "recruiter",
        active: true,
        revision: 1,
      },
    ],
    withThread: [
      {
        user: {
          user_id: "u-same",
          login_name: "recruiter.same",
          display_name: "recruiter.same",
          role: "recruiter",
          active: true,
          revision: 1,
        },
        thread: makeThread({
          staff_user_id: "u-same",
          login_name: "recruiter.same",
        }),
      },
    ],
    onRetry: noop,
    onPick: (row) => picked.push(row),
    onClose: noop,
    onCloseAutoFocus: noop,
  });
  try {
    const items = view.findAll((n) => n.type === "li");
    assert.equal(items.length, 3);
    const buttons = items.map((li) =>
      li.children.find((child) => child.type === "button"),
    );
    assert.ok(buttons[0].text().includes("Nguyễn Minh Lan"));
    assert.ok(buttons[0].text().includes("(lan.nguyen)"));
    assert.ok(buttons[1].text().includes("recruiter.two"));
    assert.equal(buttons[1].text().includes("(recruiter.two)"), false);
    assert.ok(buttons[2].text().includes("recruiter.same"));
    assert.equal(buttons[2].text().includes("(recruiter.same)"), false);

    buttons[0].props.onClick();
    assert.deepEqual(picked, [
      { userId: "u-lan", loginName: "lan.nguyen", isNew: true },
    ]);
  } finally {
    view.unmount();
  }
});

function fakeSupportSession(handlers) {
  const identity = {
    instance_id: "inst-1",
    tenant_id: "tenant-1",
    user_id: "u-admin",
    session_id: "sess-support",
    login_name: "admin",
    role: "admin",
    expires_at: "2099-01-01T00:00:00Z",
    password_change_required: false,
  };
  const ticket = { generation: 1, instanceId: "inst-1" };
  return {
    context: {
      realmKey: "local",
      mode: "standalone",
      origin: "http://127.0.0.1:8000",
      instanceId: "inst-1",
      timeoutMs: 5000,
    },
    identity: () => identity,
    ticket: () => ticket,
    isCurrent: (candidate) => candidate === ticket,
    client: () => ({
      GET: (apiPath, options) => handlers.GET(apiPath, options),
      POST: (apiPath, options) => handlers.POST(apiPath, options),
    }),
  };
}

function withVisibleDocument(run) {
  const prevDocument = globalThis.document;
  globalThis.document = {
    visibilityState: "visible",
    activeElement: null,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
    documentElement: {
      dataset: {},
      classList: {
        add() {},
        remove() {},
        contains: () => false,
        toggle: () => false,
      },
      style: { colorScheme: "" },
    },
  };
  return Promise.resolve()
    .then(run)
    .finally(() => {
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
    });
}

test("R21: SupportWorkspace unlocks composer and sends on direct #support/<lan_id> reload without draftPartner, and stays blocked on 404", async () => {
  const { SupportWorkspace } = loadTsxModule(
    "apps/desktop/src/support/workspace.tsx",
  );
  const accessSnapshot = {
    identity: {
      instance_id: "inst-1",
      tenant_id: "tenant-1",
      user_id: "u-admin",
      session_id: "sess-support",
      login_name: "admin",
      role: "admin",
      expires_at: "2099-01-01T00:00:00Z",
      password_change_required: false,
    },
    permissions: [
      "support.manage",
      "support.read",
      "support.write",
      "staff.manage",
    ],
    constraints: { page_size: 50, staff_limit: 500 },
  };

  await withVisibleDocument(async () => {
    const sentRequests = [];
    const session = fakeSupportSession({
      async GET(apiPath, options) {
        if (apiPath === "/staff/v1/support/threads") {
          return {
            response: { ok: true, status: 200 },
            data: {
              items: [
                makeThread({
                  staff_user_id: "u-other",
                  login_name: "nv.khac",
                }),
              ],
            },
          };
        }
        if (
          apiPath === "/staff/v1/support/threads/{staff_user_id}/messages" &&
          options?.params?.path?.staff_user_id === "u-lan"
        ) {
          return {
            response: { ok: true, status: 200 },
            data: {
              staff_user_id: "u-lan",
              items: [],
              has_more: false,
              next_before: null,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      async POST(apiPath, options) {
        if (apiPath === "/staff/v1/support/threads/{staff_user_id}/messages") {
          const staffUserId = options.params.path.staff_user_id;
          const body = options.body.body;
          sentRequests.push({ staffUserId, body });
          return {
            response: { ok: true, status: 200 },
            data: {
              replayed: false,
              message: makeMsg({
                id: "m-lan-1",
                seq: 1,
                author_id: "u-admin",
                author_login_name: "admin",
                author_side: "admin",
                body,
              }),
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });

    const view = mount(SupportWorkspace, {
      session,
      accessSnapshot,
      accessState: "ready",
      selectedThreadId: "u-lan",
      onSelectThread: () => {},
      blocked: false,
      onAccessRecheck: async () => true,
    });
    try {
      await view.waitFor(() =>
        Boolean(view.find((n) => n.type === "textarea")),
      );
      assert.doesNotMatch(
        view.text(),
        /Chưa xác nhận được tài khoản còn hoạt động/u,
      );
      const textarea = view.find((n) => n.type === "textarea");
      assert.ok(textarea);
      assert.equal(Boolean(textarea.props.readOnly), false);

      textarea.props.onChange({
        target: { value: "Chào Lan, nhờ xem hồ sơ." },
      });
      await view.flush();

      const form = view.find((n) => n.type === "form");
      assert.ok(form);
      form.props.onSubmit({ preventDefault() {} });

      await view.waitFor(
        () =>
          sentRequests.length === 1 &&
          view.text().includes("Chào Lan, nhờ xem hồ sơ."),
      );
      assert.deepEqual(sentRequests, [
        { staffUserId: "u-lan", body: "Chào Lan, nhờ xem hồ sơ." },
      ]);
      assert.equal(view.find((n) => n.type === "textarea")?.props.value, "");
    } finally {
      view.unmount();
    }

    const inactiveSession = fakeSupportSession({
      async GET(apiPath) {
        if (apiPath === "/staff/v1/support/threads") {
          return {
            response: { ok: true, status: 200 },
            data: { items: [] },
          };
        }
        if (apiPath === "/staff/v1/support/threads/{staff_user_id}/messages") {
          return {
            response: { ok: false, status: 404 },
            error: { code: "SUPPORT_THREAD_NOT_FOUND" },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      async POST() {
        throw new Error("must not send when thread read returned 404");
      },
    });

    const deniedView = mount(SupportWorkspace, {
      session: inactiveSession,
      accessSnapshot,
      accessState: "ready",
      selectedThreadId: "u-inactive-no-thread",
      onSelectThread: () => {},
      blocked: false,
      onAccessRecheck: async () => true,
    });
    try {
      await deniedView.waitFor(() =>
        deniedView
          .text()
          .includes(
            "Không tìm thấy cuộc trò chuyện hoặc tài khoản không hợp lệ.",
          ),
      );
      assert.equal(
        deniedView.find((n) => n.type === "textarea"),
        null,
        "must keep composer closed when server rejects reading an unlisted thread",
      );
      assert.match(
        deniedView.text(),
        /Chưa xác nhận được tài khoản còn hoạt động/u,
      );
    } finally {
      deniedView.unmount();
    }
  });
});

test("2/khung-5: SupportWorkspace attaches ResizeObserver for a recruiter after resolvedAccess transitions from loading to ready", async () => {
  const { SupportWorkspace } = loadTsxModule(
    "apps/desktop/src/support/workspace.tsx",
  );
  const recruiterIdentity = {
    instance_id: "inst-1",
    tenant_id: "tenant-1",
    user_id: "u-staff",
    session_id: "sess-recruiter",
    login_name: "recruiter.one",
    role: "recruiter",
    expires_at: "2099-01-01T00:00:00Z",
    password_change_required: false,
  };
  const accessSnapshot = {
    identity: recruiterIdentity,
    permissions: ["support.read", "support.write"],
    constraints: { page_size: 50, staff_limit: 500 },
  };
  const ticket = { generation: 1, instanceId: "inst-1" };
  const session = {
    context: {
      realmKey: "local",
      mode: "standalone",
      origin: "http://127.0.0.1:8000",
      instanceId: "inst-1",
      timeoutMs: 5000,
    },
    identity: () => recruiterIdentity,
    ticket: () => ticket,
    isCurrent: (candidate) => candidate === ticket,
    client: () => ({
      GET: async (apiPath) => {
        if (apiPath === "/staff/v1/support/threads/{staff_user_id}/messages") {
          return {
            response: { ok: true, status: 200 },
            data: {
              staff_user_id: "u-staff",
              items: [makeMsg()],
              has_more: false,
              next_before: null,
            },
          };
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      POST: async () => ({ response: { ok: true, status: 200 }, data: {} }),
    }),
  };

  const observers = [];
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.observed = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(el) {
      this.observed.push(el);
    }
    disconnect() {
      this.disconnected = true;
    }
  };

  try {
    await withVisibleDocument(async () => {
      const baseProps = {
        session,
        selectedThreadId: null,
        onSelectThread: () => {},
        blocked: false,
        onAccessRecheck: async () => true,
      };
      const view = mount(SupportWorkspace, {
        ...baseProps,
        accessSnapshot: null,
        accessState: "loading",
      });
      try {
        assert.equal(
          observers.flatMap((obs) => obs.observed).length,
          0,
          "must not observe stream before resolvedAccess is ready",
        );

        view.rerender({
          ...baseProps,
          accessSnapshot,
          accessState: "ready",
        });
        await view.waitFor(() =>
          view.text().includes("Xin chào quản trị viên"),
        );

        assert.equal(observers.length, 1);
        assert.equal(observers[0].observed.length, 1);
        assert.equal(observers[0].disconnected, false);
        const streamEl = observers[0].observed[0];
        streamEl.clientHeight = 300;
        streamEl.scrollHeight = 1200;
        streamEl.scrollTop = 700;
        observers[0].callback([]);
        assert.equal(streamEl.scrollTop, 1200);

        // Moving ready -> denied disconnects the observer; returning to ready attaches to the new DOM element.
        view.rerender({
          ...baseProps,
          accessSnapshot: null,
          accessState: "denied",
        });
        await view.flush();
        assert.equal(observers[0].disconnected, true);

        view.rerender({
          ...baseProps,
          accessSnapshot,
          accessState: "ready",
        });
        await view.waitFor(() =>
          view.text().includes("Xin chào quản trị viên"),
        );
        assert.equal(observers.length, 2);
        assert.equal(observers[1].observed.length, 1);
        assert.equal(observers[1].disconnected, false);
        const nextStreamEl = observers[1].observed[0];
        nextStreamEl.clientHeight = 300;
        nextStreamEl.scrollHeight = 1500;
        nextStreamEl.scrollTop = 900;
        observers[1].callback([]);
        assert.equal(nextStreamEl.scrollTop, 1500);
      } finally {
        view.unmount();
      }
    });
  } finally {
    if (prevResizeObserver === undefined) delete globalThis.ResizeObserver;
    else globalThis.ResizeObserver = prevResizeObserver;
  }
});

test("2/khung-4: SupportPickerDialog moves focus to h2 while verifying a new chat, then into composer once ready, and clears pending focus on error or pre-close completion", async () => {
  const { SupportWorkspace } = loadTsxModule(
    "apps/desktop/src/support/workspace.tsx",
  );
  const { createElement: h, useState: useHarnessState } = HarnessReact;
  const accessSnapshot = {
    identity: {
      instance_id: "inst-1",
      tenant_id: "tenant-1",
      user_id: "u-admin",
      session_id: "sess-support",
      login_name: "admin",
      role: "admin",
      expires_at: "2099-01-01T00:00:00Z",
      password_change_required: false,
    },
    permissions: [
      "support.manage",
      "support.read",
      "support.write",
      "staff.manage",
    ],
    constraints: { page_size: 50, staff_limit: 500 },
  };
  const lanUser = {
    user_id: "u-lan",
    login_name: "lan.nguyen",
    display_name: "Nguyễn Minh Lan",
    role: "recruiter",
    active: true,
    revision: 1,
  };
  const alphaThread = makeThread({
    staff_user_id: "u-alpha",
    login_name: "alpha.nguyen",
  });
  const alphaUser = {
    user_id: "u-alpha",
    login_name: "alpha.nguyen",
    display_name: "Nguyễn An",
    role: "recruiter",
    active: true,
    revision: 1,
  };

  function HarnessWorkspace({ session, initialSelectedThreadId }) {
    const [selectedThreadId, setSelectedThreadId] = useHarnessState(
      initialSelectedThreadId,
    );
    return h(SupportWorkspace, {
      session,
      accessSnapshot,
      accessState: "ready",
      selectedThreadId,
      onSelectThread: (nextId) => {
        setSelectedThreadId(nextId);
      },
      blocked: false,
      onAccessRecheck: async () => true,
    });
  }

  function makeScenario({
    threads,
    users,
    initialSelectedThreadId,
    deferLan = true,
  }) {
    const lanDeferred = [];
    const session = fakeSupportSession({
      async GET(apiPath, options) {
        if (apiPath === "/staff/v1/support/threads") {
          return {
            response: { ok: true, status: 200 },
            data: { items: threads },
          };
        }
        if (apiPath === "/staff/v1/users") {
          return {
            response: { ok: true, status: 200 },
            data: users,
          };
        }
        if (apiPath === "/staff/v1/support/threads/{staff_user_id}/messages") {
          const staffUserId = options?.params?.path?.staff_user_id;
          if (staffUserId === "u-alpha") {
            return {
              response: { ok: true, status: 200 },
              data: {
                staff_user_id: "u-alpha",
                items: [],
                has_more: false,
                next_before: null,
              },
            };
          }
          if (staffUserId === "u-lan") {
            if (!deferLan) {
              return {
                response: { ok: true, status: 200 },
                data: {
                  staff_user_id: "u-lan",
                  items: [],
                  has_more: false,
                  next_before: null,
                },
              };
            }
            return new Promise((resolve) => {
              lanDeferred.push(resolve);
            });
          }
        }
        return { response: { ok: false, status: 404 }, error: {} };
      },
      async POST() {
        return { response: { ok: false, status: 404 }, error: {} };
      },
    });
    const view = mount(HarnessWorkspace, { session, initialSelectedThreadId });
    return { view, lanDeferred };
  }

  await withVisibleDocument(async () => {
    for (const initial of [
      {
        label: "no active thread",
        threads: [],
        users: [lanUser],
        initialSelectedThreadId: null,
      },
      {
        label: "existing thread A open",
        threads: [alphaThread],
        users: [alphaUser, lanUser],
        initialSelectedThreadId: "u-alpha",
      },
    ]) {
      const { view, lanDeferred } = makeScenario(initial);
      try {
        await view.waitFor(
          () =>
            Boolean(
              view.find(
                (n) =>
                  n.type === "button" &&
                  n.text().includes("Nhắn cho nhân viên"),
              ),
            ) &&
            (initial.initialSelectedThreadId === null
              ? view.text().includes("Chưa có cuộc trò chuyện nào")
              : Boolean(view.find((n) => n.type === "textarea"))),
        );
        const oldTextarea = view.find((n) => n.type === "textarea");
        const opener = view.find(
          (n) => n.type === "button" && n.text().includes("Nhắn cho nhân viên"),
        );
        assert.ok(opener, initial.label);
        opener.offsetParent = {};
        opener.focus();
        opener.props.onClick();
        await view.flush();

        await view.waitFor(() =>
          Boolean(
            view.find(
              (n) =>
                n.type === "button" && n.text().includes("Nguyễn Minh Lan"),
            ),
          ),
        );
        const lanButton = view.find(
          (n) => n.type === "button" && n.text().includes("Nguyễn Minh Lan"),
        );
        assert.ok(lanButton, initial.label);
        lanButton.focus();
        lanButton.props.onClick();
        await view.flush();

        await view.waitFor(
          () =>
            lanDeferred.length === 1 &&
            view.find((n) => n.type === "textarea") === null &&
            view.text().includes("Đang xác nhận trạng thái tài khoản…"),
        );
        const chatHeading = view.find(
          (n) => n.type === "h2" && n.text().trim() === "lan.nguyen",
        );
        assert.ok(chatHeading, initial.label);
        assert.equal(
          globalThis.document.activeElement,
          chatHeading,
          `${initial.label}: focus should stay on h2 while verifying`,
        );
        assert.equal(chatHeading.isConnected, true, initial.label);

        lanDeferred.shift()({
          response: { ok: true, status: 200 },
          data: {
            staff_user_id: "u-lan",
            items: [],
            has_more: false,
            next_before: null,
          },
        });
        await view.waitFor(() =>
          Boolean(view.find((n) => n.type === "textarea")),
        );
        const textarea = view.find((n) => n.type === "textarea");
        assert.ok(textarea, initial.label);
        if (oldTextarea) {
          assert.notEqual(textarea, oldTextarea, initial.label);
        }
        assert.equal(
          globalThis.document.activeElement,
          textarea,
          `${initial.label}: focus should enter composer once ready`,
        );
        assert.equal(textarea.isConnected, true, initial.label);
      } finally {
        view.unmount();
      }
    }

    // Error branch: listMessages(u-lan) returns 404 -> focus stays on h2 and pending focus is cleared.
    {
      const { view, lanDeferred } = makeScenario({
        threads: [],
        users: [lanUser],
        initialSelectedThreadId: null,
      });
      try {
        await view.waitFor(() =>
          view.text().includes("Chưa có cuộc trò chuyện nào"),
        );
        const opener = view.find(
          (n) => n.type === "button" && n.text().includes("Nhắn cho nhân viên"),
        );
        assert.ok(opener);
        opener.offsetParent = {};
        opener.focus();
        opener.props.onClick();
        await view.flush();

        await view.waitFor(() =>
          Boolean(
            view.find(
              (n) =>
                n.type === "button" && n.text().includes("Nguyễn Minh Lan"),
            ),
          ),
        );
        const lanButton = view.find(
          (n) => n.type === "button" && n.text().includes("Nguyễn Minh Lan"),
        );
        assert.ok(lanButton);
        lanButton.focus();
        lanButton.props.onClick();
        await view.flush();

        await view.waitFor(() => lanDeferred.length === 1);
        const chatHeading = view.find(
          (n) => n.type === "h2" && n.text().trim() === "lan.nguyen",
        );
        assert.ok(chatHeading);
        assert.equal(globalThis.document.activeElement, chatHeading);

        lanDeferred.shift()({
          response: { ok: false, status: 404 },
          error: { code: "SUPPORT_THREAD_NOT_FOUND" },
        });
        await view.waitFor(() =>
          view
            .text()
            .includes(
              "Không tìm thấy cuộc trò chuyện hoặc tài khoản không hợp lệ.",
            ),
        );
        assert.equal(
          view.find((n) => n.type === "textarea"),
          null,
        );
        assert.equal(globalThis.document.activeElement, chatHeading);
        assert.equal(chatHeading.isConnected, true);

        const retryBtn = view.find(
          (n) => n.type === "button" && n.text().trim() === "Thử lại",
        );
        assert.ok(retryBtn);
        retryBtn.focus();
        retryBtn.props.onClick();
        await view.flush();
        await view.waitFor(() => lanDeferred.length === 1);
        lanDeferred.shift()({
          response: { ok: true, status: 200 },
          data: {
            staff_user_id: "u-lan",
            items: [],
            has_more: false,
            next_before: null,
          },
        });
        await view.waitFor(() =>
          Boolean(view.find((n) => n.type === "textarea")),
        );
        const textareaAfterRetry = view.find((n) => n.type === "textarea");
        assert.ok(textareaAfterRetry);
        assert.notEqual(
          globalThis.document.activeElement,
          textareaAfterRetry,
          "pending composer focus must be cleared after 404",
        );
      } finally {
        view.unmount();
      }
    }

    // Pre-close ready branch: listMessages(u-lan) already ready before onCloseAutoFocus -> focus enters composer, not opener.
    {
      const { view } = makeScenario({
        threads: [],
        users: [lanUser],
        initialSelectedThreadId: "u-lan",
        deferLan: false,
      });
      try {
        await view.waitFor(() =>
          Boolean(view.find((n) => n.type === "textarea")),
        );
        const opener = view.find(
          (n) => n.type === "button" && n.text().includes("Nhắn cho nhân viên"),
        );
        assert.ok(opener);
        opener.offsetParent = {};
        opener.focus();
        opener.props.onClick();
        await view.flush();

        await view.waitFor(() =>
          Boolean(
            view.find(
              (n) =>
                n.type === "button" && n.text().includes("Nguyễn Minh Lan"),
            ),
          ),
        );
        const lanButton = view.find(
          (n) => n.type === "button" && n.text().includes("Nguyễn Minh Lan"),
        );
        assert.ok(lanButton);
        lanButton.focus();
        lanButton.props.onClick();
        await view.flush();

        const textarea = view.find((n) => n.type === "textarea");
        assert.ok(textarea);
        assert.equal(
          globalThis.document.activeElement,
          textarea,
          "focus must land in composer when thread is already ready before onCloseAutoFocus",
        );
        assert.notEqual(globalThis.document.activeElement, opener);
      } finally {
        view.unmount();
      }
    }
  });
});

test("3.1.11: SupportPickerDialog trims whitespace display_name and falls back through staffLabel and senderDisplayName", () => {
  const { SupportPickerDialog } = loadTsxModule(
    "apps/desktop/src/support/dialogs.tsx",
  );
  const noop = () => {};
  const view = mount(SupportPickerDialog, {
    open: true,
    status: "ready",
    withoutThread: [
      {
        user_id: "u-trimmed",
        login_name: "  lan.nguyen  ",
        display_name: "  Nguyễn Minh Lan  ",
        role: "recruiter",
        active: true,
        revision: 1,
      },
      {
        user_id: "u-blank-display",
        login_name: "recruiter.three",
        display_name: "   ",
        role: "recruiter",
        active: true,
        revision: 1,
      },
      {
        user_id: "u-blank-both",
        login_name: "   ",
        display_name: "   ",
        role: "recruiter",
        active: true,
        revision: 1,
      },
    ],
    withThread: [],
    onRetry: noop,
    onPick: noop,
    onClose: noop,
    onCloseAutoFocus: noop,
  });
  try {
    const buttons = view
      .findAll((n) => n.type === "li")
      .map((li) => li.children.find((child) => child.type === "button"));
    assert.equal(buttons.length, 3);
    assert.ok(buttons[0].text().includes("Nguyễn Minh Lan (lan.nguyen)"));
    assert.ok(buttons[1].text().includes("recruiter.three"));
    assert.equal(buttons[1].text().includes("(recruiter.three)"), false);
    assert.ok(buttons[2].text().includes("Tài khoản chưa đặt tên"));
    assert.equal(buttons[2].text().includes("("), false);
  } finally {
    view.unmount();
  }
});

test("N6: empty support picker and empty thread list guide administrators to add or pick staff", () => {
  const { SupportPickerDialog } = loadTsxModule(
    "apps/desktop/src/support/dialogs.tsx",
  );
  const noop = () => {};
  const emptyPicker = mount(SupportPickerDialog, {
    open: true,
    status: "ready",
    withoutThread: [],
    withThread: [],
    onRetry: noop,
    onPick: noop,
    onClose: noop,
    onCloseAutoFocus: noop,
  });
  try {
    assert.ok(
      emptyPicker
        .text()
        .includes(
          "Chưa có nhân viên nào để nhắn. Thêm tài khoản ở Cài đặt > Tài khoản nhân viên.",
        ),
    );
  } finally {
    emptyPicker.unmount();
  }

  const adminEmptyHtml = renderView({
    accessState: "ready",
    canManage: true,
    canWrite: true,
    canPickNewStaff: true,
    viewerUserId: "u-admin",
    activeThreadId: null,
    activePartnerLoginName: null,
    activeThreadStatus: "active",
    blocked: false,
    threads: { status: "ready", items: [] },
    messages: {
      status: "idle",
      error: "",
      items: [],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
    actions: { onOpenNewChat: noop },
  });
  assert.ok(
    adminEmptyHtml.includes(
      "Chưa có cuộc trò chuyện nào. Bấm Nhắn cho nhân viên để bắt đầu.",
    ),
  );

  const nonAdminEmptyHtml = renderView({
    accessState: "ready",
    canManage: true,
    canWrite: true,
    canPickNewStaff: false,
    viewerUserId: "u-admin",
    activeThreadId: null,
    activePartnerLoginName: null,
    activeThreadStatus: "active",
    blocked: false,
    threads: { status: "ready", items: [] },
    messages: {
      status: "idle",
      error: "",
      items: [],
      hasMore: false,
      loadingMore: false,
      hasNewBelow: false,
      announcement: "",
    },
    composer: { draft: "", sending: false, error: "" },
  });
  assert.ok(nonAdminEmptyHtml.includes("Chưa có cuộc trò chuyện nào."));
  assert.equal(
    nonAdminEmptyHtml.includes("Bấm Nhắn cho nhân viên để bắt đầu."),
    false,
  );
});
