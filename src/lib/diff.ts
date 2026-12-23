// The changed files of one PR, cut down to what the page shows. GitHub gives at most 3000 files in pages of 100
// and leaves out the patch of a large or binary file; sente reads one page and caps the text it sends on.

export type GhFile = { filename: string; status: string; additions: number; deletions: number; patch?: string; previous_filename?: string };
export type DiffFile = { name: string; from?: string; status: string; add: number; del: number; patch: string | null; cut: boolean };
export type Diff = { files: DiffFile[]; total: number; more: boolean };

export const PATCH_MAX = 20_000; // characters of one file's patch
export const DIFF_MAX = 200_000; // characters of all patches together

export function trimDiff(files: GhFile[], changedFiles: number): Diff {
  let left = DIFF_MAX;
  const out = files.map((f) => {
    let patch: string | null = typeof f.patch === "string" ? f.patch : null;
    let cut = false;
    if (patch !== null) {
      const room = Math.min(PATCH_MAX, left);
      if (patch.length > room) {
        // Cut at a line end so no line is half shown.
        const end = patch.lastIndexOf("\n", room);
        patch = room > 0 ? patch.slice(0, end > 0 ? end : room) : "";
        cut = true;
      }
      left -= patch.length;
    }
    return {
      name: String(f.filename), ...(f.previous_filename ? { from: String(f.previous_filename) } : {}),
      status: String(f.status), add: Number(f.additions) || 0, del: Number(f.deletions) || 0, patch, cut,
    };
  });
  const total = Math.max(changedFiles || 0, out.length);
  return { files: out, total, more: total > out.length };
}
