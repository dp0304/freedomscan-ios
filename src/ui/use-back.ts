/** Asking before a screen is left with unsaved work: Android's back button and gesture, iOS' swipe. */
import { useFocusEffect, useNavigation } from "expo-router";
import { useCallback, useEffect, useRef } from "react";
import { BackHandler } from "react-native";

/** `ask` runs instead of going back while it is given. Close buttons call it themselves. */
export function useBack(ask: (() => void) | null): void {
  const latest = useRef(ask);
  latest.current = ask;
  const on = ask !== null;
  const navigation = useNavigation();
  useEffect(() => {
    navigation.setOptions({ gestureEnabled: !on });
  }, [on]);
  useFocusEffect(
    useCallback(() => {
      if (!on) return;
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        latest.current?.();
        return true;
      });
      return () => sub.remove();
    }, [on]),
  );
}
