// Default "Reviewed By" signatory used as the fallback in report signature
// blocks (PDF / Word) when a report has no explicit reviewed-by name.
//
// NOTE (reconstruction): the original constants were lost in a sandbox data
// loss (the file was never committed to git and no generated artifact had
// printed the defaults). The values below were reconstructed from the app's
// own user records — REVIEWED_BY_NAME is the account owner's name as it
// appears in the Users table; the designation is a generic managerial
// fallback. Both are safe to edit; per-report values saved on individual
// reports always take precedence over these defaults.
export const REVIEWED_BY_NAME = "S Sheeren Taj";
export const REVIEWED_BY_DESIGNATION = "Manager";
