// Money is stored as a decimal number but compared in integer paisa so that
// floating point noise can never approve a mismatched gateway amount.
export const roundCurrency = (value: number): number =>
    Math.round(value * 100) / 100;

export const amountsMatch = (
    first: number,
    second: number
): boolean =>
    Number.isFinite(first) &&
    Number.isFinite(second) &&
    Math.round(first * 100) === Math.round(second * 100);
