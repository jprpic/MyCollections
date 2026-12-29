/**
 * Uppercases the first letter of user-entered text, ignoring any leading whitespace.
 * Leading whitespace is preserved so trimming still happens at save time.
 */
export function capitalizeFirstLetter(value: string): string {
    return value.replace(
        /^(\s*)(\p{Ll})/u,
        (_match, leading: string, letter: string) => `${leading}${letter.toUpperCase()}`,
    );
}
