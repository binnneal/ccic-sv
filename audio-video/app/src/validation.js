import setup from "../../configuration/ccic-sv-setup.json";
import schema from "../../configuration/setup.schema.json";
import { validateSetupData } from "./validation-core.js";

export function validateSetup(data = setup) {
  return validateSetupData(data, schema);
}

export { setup };
