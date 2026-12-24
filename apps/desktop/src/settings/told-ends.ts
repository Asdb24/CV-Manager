/** How a background job of the shell ended: `run` counts the jobs of its kind. */
export type JobEnd = { run: number };

/**
 * The ends of one kind of job the person has been told, for as long as the application is open.
 * The shell keeps the last end for a screen that was closed when it came; without this, every
 * later visit would tell it again, over what has changed since.
 */
export class ToldEnds {
  #run = 0;

  tell(end: JobEnd): void {
    this.#run = Math.max(this.#run, end.run);
  }

  isNew(end: JobEnd): boolean {
    return end.run > this.#run;
  }
}
