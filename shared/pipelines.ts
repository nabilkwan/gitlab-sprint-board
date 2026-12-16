// The latest pipeline on each project's branch: which branches to ask GitLab for, and the rows a section shows.
import { MAX_PROJECTS, walkSite, type Layout, type ProjectBranch } from './layout.ts';

type PipeCard = { backlog?: boolean; hidden?: boolean; issues: { project: string }[]; mrs: { project: string; state?: string }[] };
export type BranchPipeline = ProjectBranch & {
  ref: string; url: string; error?: 'notFound' | 'noAccess' | 'failed';
  pipeline: { id: number; status: string; url: string; at: string } | null;
  failedJobs: { name: string; stage: string; url: string }[];
};

// The most branches one board asks GitLab about, over all its pages.
export const MAX_BRANCHES = 24;
export const branchKey = (b: ProjectBranch) => `${b.path}@${b.branch}`;

// The projects your cards come from, the one with most cards first.
export function projectsOf(cards: PipeCard[]): string[] {
  const count = new Map<string, number>();
  for (const c of cards) {
    if (c.backlog || c.hidden) continue;
    for (const path of new Set([...c.issues, ...c.mrs.filter((m) => m.state !== 'closed')].map((x) => x.project))) count.set(path, (count.get(path) || 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([path]) => path);
}

// What one section shows: the branches picked for it, or else your cards' projects.
const branchesFor = (picked: ProjectBranch[], cards: PipeCard[]): ProjectBranch[] =>
  (picked.length ? picked : projectsOf(cards).slice(0, MAX_PROJECTS).map((path) => ({ path, branch: '' })));

const picksOn = (layout: Layout): ProjectBranch[][] => {
  const out: ProjectBranch[][] = [];
  walkSite(layout, (n) => { if (n.type === 'ProjectPipelines') out.push(n.props.projects as ProjectBranch[]); });
  return out;
};
export const hasPipelines = (layout: Layout) => picksOn(layout).length > 0;
// Whether a section follows your cards' projects, so the cards are needed to know what to ask for.
export const followsCards = (layout: Layout) => picksOn(layout).some((picked) => !picked.length);

export function wantedBranches(layout: Layout, cards: PipeCard[]): ProjectBranch[] {
  const all = new Map(picksOn(layout).flatMap((picked) => branchesFor(picked, cards)).map((b) => [branchKey(b), b]));
  return [...all.values()].slice(0, MAX_BRANCHES);
}

// Failing ones first, then the order picked. A row without a result was not asked for: the page isn't saved yet, or the limit is reached.
export function pipelineRows(picked: ProjectBranch[], cards: PipeCard[], items: BranchPipeline[]): (ProjectBranch & { result?: BranchPipeline })[] {
  const of = new Map(items.map((i) => [branchKey(i), i]));
  const rows = branchesFor(picked, cards).map((b) => ({ ...b, result: of.get(branchKey(b)) }));
  const failing = (r: { result?: BranchPipeline }) => Number(r.result?.pipeline?.status === 'failed');
  return rows.sort((a, b) => failing(b) - failing(a));
}
