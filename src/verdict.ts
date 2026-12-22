export function classify(alone: readonly string[], after: readonly string[], reversed: readonly string[]): "insufficient" | "mixed" | "order-sensitive" | "persistent" | "not-reproduced" | "inconclusive" {
  // Validate input: ensure each group has at least 2 trials
  if (alone.length < 2 || after.length < 2 || reversed.length < 2) {
    return "insufficient";
  }

  // Only completed pass or fail observations count as evidence.
  const isValid = (group: readonly string[]): boolean => {
    for (const obs of group) {
      if (obs !== "pass" && obs !== "fail") {
        return false;
      }
    }
    return true;
  };

  if (!isValid(alone) || !isValid(after) || !isValid(reversed)) {
    return "insufficient";
  }

  // Check for internal consistency within each group
  const hasMixed = (group: readonly string[]): boolean => {
    const passes = group.filter(o => o === "pass").length;
    const fails = group.filter(o => o === "fail").length;
    return passes > 0 && fails > 0;
  };

  if (hasMixed(alone) || hasMixed(after) || hasMixed(reversed)) {
    return "mixed";
  }

  // Check for order-sensitive behavior: alone and reversed always pass, after always fails
  if (alone.every(o => o === "pass") &&
      reversed.every(o => o === "pass") &&
      after.every(o => o === "fail")) {
    return "order-sensitive";
  }

  // Check for persistent failures (all failed)
  if (alone.every(o => o === "fail") &&
      after.every(o => o === "fail") &&
      reversed.every(o => o === "fail")) {
    return "persistent";
  }

  // Check for not-reproduced (all passed)
  if (alone.every(o => o === "pass") &&
      after.every(o => o === "pass") &&
      reversed.every(o => o === "pass")) {
    return "not-reproduced";
  }

  // Default to inconclusive if no specific pattern matches
  return "inconclusive";
}
