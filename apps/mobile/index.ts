// App entry. Expo Router's entry is imported before any screen; the widget task handler must be
// registered at module scope so Android can render the widget without opening the app.
import "./src/lib/dev-warnings";
import "expo-router/entry";
import { registerWidgetTaskHandler } from "react-native-android-widget";

import { widgetTaskHandler } from "./src/widgets/widget-task-handler";

registerWidgetTaskHandler(widgetTaskHandler);
