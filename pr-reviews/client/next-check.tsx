import { useEffect, useState } from "react";
import { Text } from "react-native";

export function NextCheck({ at }: { at: string }) {
  const remaining = Date.parse(at) - useNow();
  return <Text>{remaining > 0 ? `Next check in ${countdown(remaining)}` : "Checking GitHub now…"}</Text>;
}

function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function countdown(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes} min ${String(seconds % 60).padStart(2, "0")} s` : `${seconds} s`;
}
