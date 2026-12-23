// The changed files of one PR, cut down to what the page shows. GitHub gives at most 3000 files in pages of 100
// and leaves out the patch of a large or binary file; sente reads one page and caps the text it sends on.

export type GhFile = { filename: string; status: string; additions: number; deletions: number; patch?: string; previous_filename?: string };
export type DiffFile = { name: string; from?: string; status: string; add: number; del: number; patch: string | null; cut: boolean };
export type Diff = { files: DiffFile[]; total: number | null; more: boolean };

export const PATCH_MAX = 20_000; // characters of one file's patch
export const DIFF_MAX = 200_000; // characters of all patches together

export function trimDiff(files: GhFile[], changedFiles: number, nextPage = false): Diff {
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
  // The copied count can be old or missing, so GitHub's own paging also says when files were left out.
  // total is null when files were left out but the copied count can't say how many.
  const more = nextPage || (changedFiles || 0) > out.length;
  const total = (changedFiles || 0) > out.length ? changedFiles : more ? null : out.length;
  return { files: out, total, more };
}
