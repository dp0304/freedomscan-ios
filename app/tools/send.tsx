/** Send to computer from the toolbox, without a document; `?ids=a,b` from a selection. */
import { useLocalSearchParams } from "expo-router";
import { SendScreen } from "../../src/ui/send-screen.tsx";

export default function Send() {
  const { ids } = useLocalSearchParams<{ ids?: string }>();
  return <SendScreen ids={ids ? ids.split(",").filter(Boolean) : []} />;
}
