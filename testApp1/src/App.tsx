import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { BookOpen, Library, Plus, Search, Star } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import booksData from "@/data/books.json";

type Book = {
  id: string;
  title: string;
  author: string;
  genre: string;
  status: "Reading" | "Queued" | "Finished";
  rating: number;
  notes: string;
};

const starterBooks = booksData as Book[];

const emptyBook = {
  title: "",
  author: "",
  genre: "",
  notes: "",
};

export function App() {
  const [books, setBooks] = useState<Book[]>(starterBooks);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState(emptyBook);

  const filteredBooks = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return books;
    }

    return books.filter((book) =>
      [book.title, book.author, book.genre, book.status]
        .join(" ")
        .toLowerCase()
        .includes(normalized),
    );
  }, [books, query]);

  const finishedCount = books.filter((book) => book.status === "Finished").length;
  const activeCount = books.filter((book) => book.status === "Reading").length;

  function addBook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = draft.title.trim();
    const author = draft.author.trim();
    throw new Error("Some error when adding a book");

    if (!title || !author) {
      return;
    }

    const book: Book = {
      id: crypto.randomUUID(),
      title,
      author,
      genre: draft.genre.trim() || "Unsorted",
      status: "Queued",
      rating: 0,
      notes: draft.notes.trim() || "No notes yet.",
    };

    setBooks((current) => [book, ...current]);
    setDraft(emptyBook);
  }

  return (
    <main className="min-h-screen">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
        <header className="flex flex-col justify-between gap-4 border-b pb-5 md:flex-row md:items-end">
          <div>
            <div className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Library className="h-4 w-4" />
              Personal library
            </div>
            <h1 className="text-3xl font-semibold tracking-normal">
              Book Tracker
            </h1>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Track what you are reading, keep quick notes, and open each book
              to review details.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center sm:min-w-80">
            <Stat label="Books" value={books.length} />
            <Stat label="Reading" value={activeCount} />
            <Stat label="Finished" value={finishedCount} />
          </div>
        </header>

        <section className="grid gap-6 lg:grid-cols-[360px_1fr]">
          <Card>
            <CardHeader>
              <CardTitle>Add a book</CardTitle>
              <CardDescription>
                New books start in the queued list.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form className="grid gap-4" onSubmit={addBook}>
                <Field label="Title" htmlFor="title">
                  <Input
                    id="title"
                    placeholder="A Wizard of Earthsea"
                    value={draft.title}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        title: event.target.value,
                      }))
                    }
                  />
                </Field>
                <Field label="Author" htmlFor="author">
                  <Input
                    id="author"
                    placeholder="Ursula K. Le Guin"
                    value={draft.author}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        author: event.target.value,
                      }))
                    }
                  />
                </Field>
                <Field label="Genre" htmlFor="genre">
                  <Input
                    id="genre"
                    placeholder="Fantasy"
                    value={draft.genre}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        genre: event.target.value,
                      }))
                    }
                  />
                </Field>
                <Field label="Notes" htmlFor="notes">
                  <Textarea
                    id="notes"
                    placeholder="Why this book is on your list..."
                    value={draft.notes}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        notes: event.target.value,
                      }))
                    }
                  />
                </Field>
                <Button type="submit">
                  <Plus className="h-4 w-4" />
                  Add book
                </Button>
              </form>
            </CardContent>
          </Card>

          <section className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-xl font-semibold">Reading list</h2>
                <p className="text-sm text-muted-foreground">
                  Click a book to open its details.
                </p>
              </div>
              <label className="relative block sm:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  className="pl-9"
                  placeholder="Search books"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
            </div>

            <div className="grid gap-3">
              {filteredBooks.map((book) => (
                <button
                  key={book.id}
                  className="rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setSelectedBook(book)}
                >
                  <Card className="transition-colors hover:border-primary/50 hover:bg-muted/40">
                    <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="truncate text-base font-semibold">
                            {book.title}
                          </h3>
                          <Badge
                            variant={
                              book.status === "Reading" ? "default" : "secondary"
                            }
                          >
                            {book.status}
                          </Badge>
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {book.author} · {book.genre}
                        </p>
                      </div>
                      <Rating rating={book.rating} />
                    </CardContent>
                  </Card>
                </button>
              ))}

              {filteredBooks.length === 0 && (
                <Card>
                  <CardContent className="p-8 text-center text-sm text-muted-foreground">
                    No books match your search.
                  </CardContent>
                </Card>
              )}
            </div>
          </section>
        </section>
      </div>

      <Dialog
        open={Boolean(selectedBook)}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedBook(null);
          }
        }}
      >
        {selectedBook && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{selectedBook.title}</DialogTitle>
              <DialogDescription>
                {selectedBook.author} · {selectedBook.genre}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <Badge>{selectedBook.status}</Badge>
                <Rating rating={selectedBook.rating} />
              </div>
              <div className="rounded-lg border bg-background p-4">
                <div className="mb-2 flex items-center gap-2 text-sm font-medium">
                  <BookOpen className="h-4 w-4" />
                  Notes
                </div>
                <p className="text-sm leading-6 text-muted-foreground">
                  {selectedBook.notes}
                </p>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </main>
  );
}

function Field({
  children,
  htmlFor,
  label,
}: {
  children: ReactNode;
  htmlFor: string;
  label: string;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

function Rating({ rating }: { rating: number }) {
  if (rating <= 0) {
    return <span className="text-sm text-muted-foreground">Unrated</span>;
  }

  return (
    <div
      aria-label={`${rating} out of 5 stars`}
      className="flex items-center gap-1 text-amber-600"
    >
      {Array.from({ length: 5 }, (_, index) => (
        <Star
          key={index}
          className="h-4 w-4"
          fill={index < rating ? "currentColor" : "none"}
        />
      ))}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2">
      <div className="text-lg font-semibold">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}
