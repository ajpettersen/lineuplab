import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { wipeQueryCache } from "../src/lib/query-wipe.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A page watching one slow request, the way the invite page watches its invite. */
function watchSlowQuery(qc: QueryClient) {
  let calls = 0;
  const observer = new QueryObserver(qc, {
    queryKey: ["invite", "tok"],
    queryFn: async () => {
      calls += 1;
      await wait(30);
      return { teamName: "Testville Tigers", call: calls };
    },
    retry: false,
  });
  const stop = observer.subscribe(() => {});
  return { observer, stop, calls: () => calls };
}

// The bug: clear() mid-request leaves the page loading for ever.
{
  const qc = new QueryClient();
  const page = watchSlowQuery(qc);
  await wait(5);
  qc.clear();
  await wait(120);
  assert.equal(page.observer.getCurrentResult().isLoading, true, "clear() strands a page that is mid-request");
  page.stop();
}

// The fix: the page gets its data, from a request made after the wipe.
{
  const qc = new QueryClient();
  const page = watchSlowQuery(qc);
  await wait(5);
  await wipeQueryCache(qc);
  const result = page.observer.getCurrentResult();
  assert.equal(result.isLoading, false);
  assert.equal(result.data?.teamName, "Testville Tigers");
  assert.equal(result.data?.call, 2, "the answer shown was asked for after the wipe");
  page.stop();
}

// Nothing from before the wipe survives it.
{
  const qc = new QueryClient();
  qc.setQueryData(["old-team", "players"], ["Someone Else's Player"]);
  let fresh = 0;
  const observer = new QueryObserver(qc, { queryKey: ["shown"], queryFn: async () => `fresh ${++fresh}` });
  const stop = observer.subscribe(() => {});
  await wait(10);
  qc.setQueryData(["shown"], "previous coach's data");
  await wipeQueryCache(qc);
  assert.equal(qc.getQueryData(["old-team", "players"]), undefined, "unwatched data is gone");
  assert.equal(observer.getCurrentResult().data, "fresh 2", "watched data was fetched again");
  stop();
}

// Saves queued by the previous session are dropped, as clear() did.
{
  const qc = new QueryClient();
  qc.getMutationCache().build(qc, { mutationFn: async () => 1 });
  assert.equal(qc.getMutationCache().getAll().length, 1);
  await wipeQueryCache(qc);
  assert.equal(qc.getMutationCache().getAll().length, 0);
}

console.log("query-wipe: ok");
process.exit(0);
