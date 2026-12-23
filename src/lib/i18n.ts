// Words on the page, in each language sente speaks. Add a language by adding a dictionary with every key.

export type Lang = "en" | "ja";
export const LANGS: readonly Lang[] = ["en", "ja"];
export const LANG_NAME: Record<Lang, string> = { en: "English", ja: "日本語" };

const en = {
  tagline: "A command room for solo developers working with AI crews.",
  signIn: "Sign in with GitHub",
  signInAgain: "Please sign in again so sente can check which repos you can still see.",
  signInAgainLink: "Sign in again",
  signOut: "Sign out",
  source: "Source",
  today: "Today",
  readyBadge: "to merge",
  summary: (prs: number, cards: number) => `${prs} pull requests · ${cards} other cards`,
  account: "Account",
  signedInAs: "Signed in as",
  githubProfile: "Your GitHub profile",
  language: "Language",
  groupReady: "Ready to merge",
  groupFix: "Needs fixes",
  groupWaiting: "Waiting for review or checks",
  others: "Issues and decisions",
  noPrs: "No open pull requests.",
  noCards: "Nothing else to sort.",
  merge: "Merge",
  showChanges: "Changes",
  hideChanges: "Hide changes",
  loading: "Loading…",
  noPatch: "No preview for this file (too large or not text). Open it on GitHub.",
  patchCut: "Cut short here. See the rest on GitHub.",
  moreFiles: (shown: number | string, total: number | string) => `Showing ${shown} of ${total} files. See the rest on GitHub.`,
  moreFilesUnknown: (shown: number | string) => `Showing the first ${shown} files. See the rest on GitHub.`,
  renamedFrom: "from",
  filterKind: "Filter by kind",
  filterAll: "All",
  searchPlaceholder: "Search titles, labels and repos",
  filterPrIssue: "Pull requests or issues",
  bothPrIssue: "PRs and issues",
  onlyPr: "PRs only",
  onlyIssue: "Issues only",
  filterRepo: "Repository",
  allRepos: "All repositories",
  noMatch: "No cards match.",
  hold: "Hold",
  wait: "Wait",
  cancel: "Cancel",
  confirmMerge: (what: string) => `Merge ${what} on GitHub?`,
  confirmMergeNote: "This cannot be undone from sente.",
  doneMerge: "Merged",
  doneHold: "Put on hold",
  doneWait: "Marked as waiting",
  doneTodo: "Put back",
  undo: "Undo",
  backToTodo: "Put back",
  todoView: "To do",
  sortedView: "Sorting",
  failed: "Could not update GitHub",
  kind: { decision: "Decision", human: "Your task", merge: "Merge", review: "Review", issue: "Issue" } as Record<string, string>,
  stateUnreadable: "state could not be read",
  stateNotRead: "state not read yet",
  reviewOk: "review ✓", reviewFindings: "review: findings", reviewUnknown: "review: too many to read", reviewPending: "review running", reviewNone: "review –",
  testsPass: "tests ✓", testsFail: "tests ✗", testsPending: "tests running", testsNone: "no tests",
  conflict: "conflict", behind: "behind base", blocked: "blocked by rules",
  size: (files: number | null, add: number | null, del: number | null) => `${files} files · +${add} −${del}`,
};

export type Dict = typeof en;

const ja: Dict = {
  tagline: "AI の仲間と開発する個人開発者のための司令室。",
  signIn: "GitHub でサインイン",
  signInAgain: "見られるリポを確かめ直すため、もう一度サインインしてください。",
  signInAgainLink: "もう一度サインイン",
  signOut: "サインアウト",
  source: "ソースコード",
  today: "今日",
  readyBadge: "マージ可",
  summary: (prs, cards) => `プルリク ${prs} 件 · ほかのカード ${cards} 件`,
  account: "アカウント",
  signedInAs: "サインイン中",
  githubProfile: "GitHub のプロフィール",
  language: "言語",
  groupReady: "マージできる",
  groupFix: "直しが要る",
  groupWaiting: "レビューやテストの待ち",
  others: "Issue と決裁",
  noPrs: "開いているプルリクはありません。",
  noCards: "ほかに仕分けるものはありません。",
  merge: "マージ",
  showChanges: "変更",
  hideChanges: "変更を閉じる",
  loading: "読み込み中…",
  noPatch: "このファイルは表示できません（大きすぎるか、文字ではありません）。GitHub で見てください。",
  patchCut: "ここで省略しました。続きは GitHub で見てください。",
  moreFiles: (shown, total) => `${total} 個のうち ${shown} 個を表示しています。残りは GitHub で見てください。`,
  moreFilesUnknown: (shown) => `最初の ${shown} 個を表示しています。残りは GitHub で見てください。`,
  renamedFrom: "元",
  filterKind: "種類でしぼる",
  filterAll: "すべて",
  searchPlaceholder: "題名・ラベル・リポで探す",
  filterPrIssue: "PR か Issue か",
  bothPrIssue: "PR と Issue",
  onlyPr: "PR だけ",
  onlyIssue: "Issue だけ",
  filterRepo: "リポ",
  allRepos: "すべてのリポ",
  noMatch: "当てはまるカードはありません。",
  hold: "保留",
  wait: "待ち",
  cancel: "やめる",
  confirmMerge: (what) => `${what} を GitHub でマージしますか？`,
  confirmMergeNote: "sente からは取り消せません。",
  doneMerge: "マージしました",
  doneHold: "保留にしました",
  doneWait: "待ちにしました",
  doneTodo: "未処理に戻しました",
  undo: "取り消す",
  backToTodo: "未処理に戻す",
  todoView: "未処理",
  sortedView: "仕分け",
  failed: "GitHub を更新できませんでした",
  kind: { decision: "決裁", human: "あなたの作業", merge: "マージ", review: "レビュー", issue: "Issue" },
  stateUnreadable: "状態を読めませんでした",
  stateNotRead: "状態をまだ読んでいません",
  reviewOk: "レビュー ✓", reviewFindings: "レビュー: 指摘あり", reviewUnknown: "レビュー: 多すぎて読めない", reviewPending: "レビュー中", reviewNone: "レビュー –",
  testsPass: "テスト ✓", testsFail: "テスト ✗", testsPending: "テスト中", testsNone: "テストなし",
  conflict: "衝突あり", behind: "土台が古い", blocked: "ルールで止まっている",
  size: (files, add, del) => `${files} ファイル · +${add} −${del}`,
};

export const DICT: Record<Lang, Dict> = { en, ja };

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGS as readonly string[]).includes(v);
}

/** The saved choice if there is one; otherwise the first supported language the browser asks for; otherwise English. */
export function pickLang(saved: string | null, acceptLanguage: string | null): Lang {
  if (isLang(saved)) return saved;
  for (const part of (acceptLanguage || "").split(",")) {
    const code = part.trim().split(";")[0].toLowerCase().split("-")[0];
    if (isLang(code)) return code;
  }
  return "en";
}
