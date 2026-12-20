/**
 * The format version every file in `~/.agentopia/cache` carries in its
 * `schema` field: a whole number from 1, raised by one whenever the file's
 * shape changes. A reader that meets another version either migrates it or,
 * where the file only saves work (it can be read again from its source),
 * starts afresh.
 *
 * @asType integer
 * @minimum 1
 */
export type CacheVersion = number;
