// The latest pipeline on each project's branch, failing ones first, each linking to GitLab.
import type { ProjectBranch } from '../../../shared/layout.ts';
import { pipelineRows, type BranchPipeline } from '../../../shared/pipelines.ts';
import { S, useStore } from '../store.ts';
import { ago, cx, fullDate, shortProject, StatusIcon } from '../lib/util.tsx';
import { Empty, Section, type Base } from './Sections.tsx';

const WORDS: Record<string, string> = {
  success: 'Passed', failed: 'Failed', running: 'Running', canceled: 'Canceled', canceling: 'Canceling', skipped: 'Skipped', manual: 'Waits for a manual step', scheduled: 'Scheduled',
  created: 'Waiting to start', pending: 'Waiting to start', preparing: 'Waiting to start', waiting_for_resource: 'Waiting to start', waiting_for_callback: 'Waiting to start',
};
const PROBLEMS = { notFound: "Not found, or you can't see it", noAccess: "You can't see its pipelines", failed: "Couldn't be loaded" };

function words(r?: BranchPipeline): string {
  if (!r) return S.editing ? 'Shows after you save' : S.pipelines.items ? 'Not checked: too many projects on this board' : S.pipelines.error ? PROBLEMS.failed : 'Loading…';
  if (r.error) return PROBLEMS[r.error];
  if (!r.pipeline) return 'No pipeline yet';
  const [first, ...more] = r.failedJobs;
  return (WORDS[r.pipeline.status] || r.pipeline.status) + (first ? `: ${first.name}${more.length ? ` and ${more.length} more` : ''}` : '');
}

export function ProjectPipelinesPart(p: Base & { projects: ProjectBranch[] }) {
  useStore();
  const rows = pipelineRows(p.projects || [], S.board?.cards || [], S.pipelines.items || []);
  return (
    <Section type="ProjectPipelines" p={p}>
      {!rows.length ? <Empty>{S.board ? 'No projects yet. They come from your cards, or edit the board to pick some.' : 'Loading…'}</Empty> : (
        <ul className="pipes">{rows.map(({ path, branch, result: r }) => {
          const status = r?.pipeline?.status;
          const jobs = r?.failedJobs.map((j) => `${j.name} (${j.stage})`).join(', ');
          return (
            <li key={`${path}@${branch}`}>
              <a className={cx('pipe', status === 'failed' && 'bad')} href={r?.pipeline?.url || r?.url || undefined} target="_blank" rel="noopener noreferrer" title={jobs ? `Failed: ${jobs}` : path} onClick={(e) => { if (S.editing) e.preventDefault(); }}>
                <StatusIcon status={status} title={words(r)} />
                <span className="pipe-name"><b>{shortProject(path)}</b>{(r?.ref || branch) && <span className="pipe-branch">{r?.ref || branch}</span>}</span>
                {r?.pipeline && <time title={fullDate(r.pipeline.at)}>{ago(r.pipeline.at)}</time>}
                <span className="pipe-why">{words(r)}</span>
              </a>
            </li>
          );
        })}</ul>
      )}
    </Section>
  );
}
