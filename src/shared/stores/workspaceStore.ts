import { create } from "zustand";
import type { Citation, DoneMeta, Task } from "@/shared/types/api";
import type { PageContent, TabContext } from "@/shared/types/messages";
export interface Turn {
  id: string;
  role: "user" | "assistant";
  text: string;
  status: "streaming" | "done" | "error" | "interrupted";
  citations: Citation[];
  meta?: DoneMeta;
  error?: string;
  persistedMessageId?: string;
}
export interface ReadingSpace {
  context: TabContext;
  page?: PageContent;
  selection: string;
  draft: string;
  task: Task;
  conversationId?: string;
  intent?: "highlight";
  turns: Turn[];
}
interface WorkspaceState {
  owner: string | null;
  spaces: Record<string, ReadingSpace>;
  ensure: (key: string, context: TabContext) => void;
  update: (key: string, apply: (space: ReadingSpace) => ReadingSpace) => void;
  reset: (owner: string | null) => void;
}
export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  owner: null,
  spaces: {},
  ensure: (key, context) =>
    set((state) =>
      state.spaces[key]
        ? state
        : {
            spaces: {
              ...state.spaces,
              [key]: {
                context,
                selection: "",
                draft: "",
                task: "chat",
                turns: [],
              },
            },
          },
    ),
  update: (key, apply) =>
    set((state) =>
      state.spaces[key]
        ? { spaces: { ...state.spaces, [key]: apply(state.spaces[key]) } }
        : state,
    ),
  reset: (owner) => set({ owner, spaces: {} }),
}));
