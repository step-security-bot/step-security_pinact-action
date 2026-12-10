import * as core from "@actions/core";
import { main } from "./run";
import { validateSubscription } from './subscription';

try {
  await validateSubscription();
  await main();
} catch (error) {
  core.setFailed(
    error instanceof Error ? error.message : JSON.stringify(error),
  );
}
