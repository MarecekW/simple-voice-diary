// The operator's commands. They open the database directly, so they work
// while the server is running and when nobody can sign in any more.
import { randomUUID } from "node:crypto";
import { hashPassword } from "../auth/password.js";
import { Ids } from "../common/ids.js";
import { openDatabase, writeMeta } from "../db/database.js";
import { DevicesRepo } from "../devices/devices.repo.js";
import { UsersRepo } from "../users/users.repo.js";

const USAGE = `Usage: diary <command>

  reset-password <username>   set a new temporary password and sign the user out everywhere
  reset-sync-epoch            make every client resync from scratch (run after restoring a backup)
`;

/** Runs one command. Returns the process exit code; writes results with `print`. */
export async function runCommand(
  args: string[],
  dataDir: string,
  print: (line: string) => void,
): Promise<number> {
  const [command, ...rest] = args;
  if (command === undefined || command === "help" || command === "--help") {
    print(USAGE);
    return 0;
  }

  if (command === "reset-password") {
    const username = rest[0]?.trim().toLowerCase();
    if (username === undefined || username === "") {
      print("Usage: diary reset-password <username>");
      return 1;
    }
    const password = new Ids().temporaryPassword();
    const passwordHash = await hashPassword(password);
    const { db, close } = openDatabase(dataDir);
    try {
      const now = new Date().toISOString();
      const users = new UsersRepo(db);
      const devices = new DevicesRepo(db);
      const found = db.transaction(
        (tx) => {
          const user = users.byUsername(username, tx);
          if (user === undefined) return false;
          users.update(tx, user.id, { passwordHash, mustChangePassword: true, updatedAt: now });
          devices.revokeAll(tx, user.id, now);
          return true;
        },
        { behavior: "immediate" },
      );
      if (!found) {
        print(`No user named "${username}".`);
        return 1;
      }
      print(`Temporary password for ${username}: ${password}`);
      print(
        "They are signed out on every device and must choose a new password at the next sign-in.",
      );
      return 0;
    } finally {
      close();
    }
  }

  if (command === "reset-sync-epoch") {
    const { db, close } = openDatabase(dataDir);
    try {
      const epoch = randomUUID();
      writeMeta(db, "sync_epoch", epoch);
      print(`New sync epoch: ${epoch}`);
      print("Every client will pull everything again and re-upload what this server is missing.");
      return 0;
    } finally {
      close();
    }
  }

  print(`Unknown command "${command}".\n\n${USAGE}`);
  return 1;
}
