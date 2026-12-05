import { create } from "zustand";
import { restoreSession, type LocalSession } from "@/shared/services/session";
interface AuthState {
  ready: boolean;
  session: LocalSession | null;
  hydrate: () => Promise<void>;
}
export const useAuthStore = create<AuthState>((set) => ({
  ready: false,
  session: null,
  hydrate: async () => {
    const session = await restoreSession();
    set({ session, ready: true });
  },
}));
