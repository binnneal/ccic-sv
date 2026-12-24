import setup from "../../configuration/ccic-sv-setup.json";
import validateCompiledSchema from "virtual:setup-schema-validator";
import { validateSetupWithCompiledSchema } from "./validation-core.js";

export function validateSetup(data = setup) {
  return validateSetupWithCompiledSchema(data, validateCompiledSchema);
}

export { setup };
