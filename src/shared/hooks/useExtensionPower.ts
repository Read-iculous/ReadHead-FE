import { useEffect, useState } from "react";
import {
  readExtensionEnabled,
  setExtensionEnabled,
  subscribeExtensionPower,
} from "@/shared/services/extensionPower";
export function useExtensionPower() {
  const [enabled, setEnabled] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let current = true;
    let revision = 0;
    const unsubscribe = subscribeExtensionPower((value) => {
      revision += 1;
      if (current) {
        setEnabled(value);
        setReady(true);
      }
    });
    void readExtensionEnabled()
      .then((value) => {
        if (current && revision === 0) {
          setEnabled(value);
          setReady(true);
        }
      })
      .catch((failure) => {
        if (current) {
          setError(failure);
          setReady(true);
        }
      });
    return () => {
      current = false;
      unsubscribe();
    };
  }, []);
  return {
    enabled,
    ready,
    busy,
    error,
    change: async (value: boolean) => {
      setBusy(true);
      setError(null);
      try {
        await setExtensionEnabled(value);
      } catch (failure) {
        setError(failure);
      } finally {
        setBusy(false);
      }
    },
  };
}
