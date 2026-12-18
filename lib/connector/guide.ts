// The guide: the studio's plain words explanation of each build, by topic.
//
// Keyed by project id, so a topic written for one client's build can never be
// read through another's key. EMPTY on purpose in this first build: the guide is
// written from each project's canon and shown to Pen before a client's Claude can
// read a line of it. Until a project has topics, the guide tool says so and points
// the Claude at search, which answers from the work log.

export type GuideTopic = {
  /** Short and stable, for asking by name ("checkout"). */
  slug: string;
  title: string;
  /** One sentence, shown in the list of topics. */
  summary: string;
  /** The topic itself, in everyday words. */
  body: string;
};

export const GUIDE: Record<string, readonly GuideTopic[]> = {};

export function topicsFor(projectId: string): readonly GuideTopic[] {
  return Object.prototype.hasOwnProperty.call(GUIDE, projectId) ? GUIDE[projectId] : [];
}
