// The picture on the playback notification and the lock screen: the app's mark. Android
// colours its media player from it.
import { Asset } from "expo-asset";

let made: Promise<string | undefined> | undefined;

/** A `file://` URL of the mark, or nothing: the notification goes without a picture then. */
export function lockScreenArt(): Promise<string | undefined> {
  made ??= (async () => {
    try {
      const mark = Asset.fromModule(require("../../assets/icon.png") as number);
      // In a release build a bundled image is a resource name, which `fromModule` hands back
      // as it is for images; a new asset of that URI is copied to a file by the native side,
      // since the notification can read only a URL. The copy is cached under the image's
      // content hash: cached under its name, a new icon would never replace the old copy.
      const copy = await new Asset({
        name: "lock-screen-art",
        type: mark.type,
        hash: mark.hash,
        uri: mark.uri,
      }).downloadAsync();
      return copy.localUri?.startsWith("file://") === true ? copy.localUri : undefined;
    } catch {
      return undefined;
    }
  })();
  return made;
}
