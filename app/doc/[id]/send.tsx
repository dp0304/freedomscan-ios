/** Send this document to the computer; `?ids=a,b` from a selection. */
import { useLocalSearchParams } from "expo-router";
import { SendScreen } from "../../../src/ui/send-screen.tsx";

export default function SendDocument() {
  const { id, ids } = useLocalSearchParams<{ id: string; ids?: string }>();
  return <SendScreen ids={ids ? ids.split(",").filter(Boolean) : [id]} />;
}
