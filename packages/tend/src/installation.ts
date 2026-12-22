// The receipt an installed copy keeps, and its report to the product's maker. It runs on the owner's machine beside the
// copy, so it imports only Node. A recall it hears of is written down for the owner: nothing here changes, stops or
// updates the copy.
//
//   node installation.ts keep <folder> <product> <commit>   after each install or update
//   node installation.ts check <folder>                     report the receipt and ask whether its commit is recalled
//   node installation.ts refuse <folder> <reason>           decline the recall the last check wrote down
//
// check and refuse read the report address from SHIP_REPORT_URL, because whoever holds it can report as this copy.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { InstallReceipt, Recall } from "../../contracts/src/receipt.ts";

const receiptFile = "ship-receipt.json",
  noticeFile = "ship-recall.json";

// Written beside the target and renamed, so a crash part-way leaves the earlier file whole.
function write(folder: string, name: string, data: unknown) {
  const part = join(folder, name + ".part");
  writeFileSync(part, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  renameSync(part, join(folder, name));
}
const read = <T>(folder: string, name: string): T | undefined => {
  const path = join(folder, name);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : undefined;
};

export function keepReceipt(folder: string, product: string, commit: string): InstallReceipt {
  if (!product || !/^[a-f0-9]{40}$/.test(commit)) throw Error("A receipt needs a product name and a full commit");
  const receipt: InstallReceipt = { version: 1, product, commit, installedAt: new Date().toISOString() };
  write(folder, receiptFile, receipt);
  return receipt;
}
/** The recall the last check wrote down, or undefined when that check heard of none. */
export const readNotice = (folder: string) => read<Recall>(folder, noticeFile);

/** Reports the receipt. The recall of this copy's commit is kept beside it, and removed once the copy has left that commit. */
export async function checkIn(folder: string, address: string, refusal?: string): Promise<Recall | null> {
  const receipt = read<InstallReceipt>(folder, receiptFile);
  if (!receipt) throw Error(`No ${receiptFile} in ${folder}: run keep first`);
  const url = new URL(address);
  if (url.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(url.hostname)) throw Error("The report address must use HTTPS");
  const notice = refusal === undefined ? undefined : readNotice(folder);
  if (refusal !== undefined && !notice) throw Error("No recall to refuse: run check first");
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ receipt, ...(notice ? { refuse: { recall: notice.id, reason: refusal } } : {}) }),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw Error(`The maker answered HTTP ${response.status}`);
  const { recall } = (await response.json()) as { recall: Recall | null };
  if (recall === null) rmSync(join(folder, noticeFile), { force: true });
  else if (recall?.commit === receipt.commit) write(folder, noticeFile, recall);
  else throw Error("The maker's answer does not name this copy's commit");
  return recall;
}

if (import.meta.main) {
  const [op, folder, ...rest] = process.argv.slice(2);
  if (!folder || !["keep", "check", "refuse"].includes(op ?? "") || (op === "refuse" && !rest[0])) {
    console.error("Use keep <folder> <product> <commit>, check <folder> or refuse <folder> <reason>");
    process.exit(2);
  }
  if (op === "keep") console.log(JSON.stringify(keepReceipt(folder, rest[0] ?? "", rest[1] ?? "")));
  else {
    const address = process.env.SHIP_REPORT_URL;
    if (!address) throw Error("SHIP_REPORT_URL is not set");
    const recall = await checkIn(folder, address, op === "refuse" ? rest[0] : undefined);
    console.log(
      recall
        ? `${op === "refuse" ? "Refusal sent. " : ""}Commit ${recall.commit} is recalled: ${recall.reason}\nAfter the repair: ${recall.condition}\nRepaired by commit ${recall.fixedBy}. Nothing was changed here.`
        : "No recall concerns this copy.",
    );
  }
}
