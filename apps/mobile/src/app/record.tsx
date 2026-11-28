// Where the widget and the launcher shortcut land: a widget cannot detect a
// hold, so opening this link starts a locked recording and shows the day it will appear in.
import { Redirect } from "expo-router";
import { useEffect } from "react";

import { startLocked } from "~/lib/record-controller";

export default function RecordLink() {
  useEffect(() => startLocked(), []);
  return <Redirect href="/" />;
}
