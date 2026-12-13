/**
 * NetReplay CLI Stable Exit Codes
 *
 * Deterministic process exit codes conforming to Step 11 & Step 14 specifications:
 * - 0: All required checks / assertions passed (SUCCESS)
 * - 1: One or more configured regression criteria failed (REGRESSION_DETECTED / OPERATION_FAILED)
 * - 2: Invalid configuration, arguments, or validation failure (INVALID_CONFIG / INVALID_ARGUMENTS)
 * - 3: Required dependency or engine unavailable (DEPENDENCY_UNAVAILABLE)
 * - 4: Experiment or overall deadline exceeded (TIMEOUT)
 * - 5: Execution or infrastructure error (EXECUTION_ERROR)
 * - 6: Cancellation or process interruption (CANCELLED / INTERRUPTED)
 */

export const EXIT_CODES = {
  SUCCESS: 0,
  REGRESSION_DETECTED: 1,
  OPERATION_FAILED: 1,
  INVALID_CONFIG: 2,
  INVALID_ARGUMENTS: 2,
  DEPENDENCY_UNAVAILABLE: 3,
  TIMEOUT: 4,
  EXECUTION_ERROR: 5,
  CANCELLED: 6,
  INTERRUPTED: 6,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

