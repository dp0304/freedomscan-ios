import { Redirect } from "expo-router";

/** An address nobody knows (an old link, a reminder of an older version): home, not an error page. */
export default function NotFound() {
  return <Redirect href="/" />;
}
