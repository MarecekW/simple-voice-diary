// Imported first by the app entry. NativeWind registers React Native's ImageBackground as it
// loads, which logs a deprecation warning that is not ours to fix; in development builds its
// banner covers the record key.
import { LogBox } from "react-native";

LogBox.ignoreLogs(["ImageBackground is deprecated"]);
