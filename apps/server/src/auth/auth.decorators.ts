import { applyDecorators } from "@nestjs/common";
import { ApiBearerAuth } from "@nestjs/swagger";
import { ApiErrors } from "../common/api-error.js";

/**
 * Documents what the guard requires and answers on every authenticated operation. The
 * X-Client-Version header is described once, in the contract's introduction: making it a
 * parameter of every operation would force generated clients to pass it by hand each time.
 */
export function Authed(): MethodDecorator & ClassDecorator {
  return applyDecorators(ApiBearerAuth("deviceToken"), ApiErrors(400, 401, 403, 426));
}
