import { core } from "../lib/ipc";

export const edit = (
  entryId: string,
  change: {
    fields?: Record<string, string | null>;
    tagsAdd?: string[];
    tagsRemove?: string[];
    tagsOrder?: string[];
  },
) =>
  core.editEntry(entryId, {
    fields: change.fields ?? {},
    tagsAdd: change.tagsAdd ?? [],
    tagsRemove: change.tagsRemove ?? [],
    tagsOrder: change.tagsOrder ?? null,
  });
