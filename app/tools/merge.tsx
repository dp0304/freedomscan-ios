import { useLocalSearchParams } from "expo-router";
import { MergeTool } from "../../src/ui/merge-tool.tsx";

/** `?ids=a,b`: documents that were ticked in the list. */
export default function Merge() {
  const { ids } = useLocalSearchParams<{ ids?: string }>();
  return <MergeTool ids={ids ? ids.split(",").filter(Boolean) : []} />;
}
