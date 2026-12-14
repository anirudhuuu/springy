package dev.springy;

import jakarta.persistence.*;
import java.util.*;
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@SpringBootApplication
public class TestApp {
    public static void main(String[] args) { SpringApplication.run(TestApp.class, args); }

    @Bean SecurityFilterChain chain(HttpSecurity http) throws Exception {
        return http.csrf(c -> c.disable())
                .authorizeHttpRequests(a -> a.requestMatchers("/api/admin/**").hasRole("ADMIN").anyRequest().permitAll())
                .httpBasic(Customizer.withDefaults()).build();
    }

    @Bean UserDetailsService users() {
        var enc = org.springframework.security.crypto.password.NoOpPasswordEncoder.getInstance();
        return new InMemoryUserDetailsManager(
                User.withUsername("alice").password("{noop}pw").roles("CUSTOMER").build(),
                User.withUsername("root").password("{noop}pw").roles("ADMIN").build());
    }

    @Bean CommandLineRunner seed(AuthorRepository authors) {
        return args -> {
            for (int i = 1; i <= 15; i++) {
                Author a = new Author("Author " + i);
                for (int j = 1; j <= 2; j++) a.books.add(new Book("Book " + i + "." + j, a));
                authors.save(a);
            }
        };
    }
}

@Entity class Author {
    @Id @GeneratedValue Long id;
    String name;
    @OneToMany(mappedBy = "author", cascade = CascadeType.ALL, fetch = FetchType.LAZY) List<Book> books = new ArrayList<>();
    Author() {}
    Author(String name) { this.name = name; }
}

@Entity class Book {
    @Id @GeneratedValue Long id;
    String title;
    @ManyToOne Author author;
    Book() {}
    Book(String title, Author author) { this.title = title; this.author = author; }
}

@Entity class Note {
    @Id @GeneratedValue Long id;
    String text;
    Note() {}
    Note(String text) { this.text = text; }
}

interface AuthorRepository extends JpaRepository<Author, Long> {}
interface NoteRepository extends JpaRepository<Note, Long> {}

@Service
class LibraryService {
    private final AuthorRepository authors;
    private final NoteRepository notes;
    LibraryService(AuthorRepository authors, NoteRepository notes) { this.authors = authors; this.notes = notes; }

    @Transactional(readOnly = true)
    public List<String> titlesPerAuthor() {            // lazy loading inside the loop = N+1
        List<String> out = new ArrayList<>();
        for (Author a : authors.findAll()) out.add(a.name + ": " + a.books.size());
        return out;
    }

    @Transactional
    public void saveThenFail() {                        // unchecked exception: rolls back
        notes.save(new Note("will be rolled back"));
        throw new IllegalStateException("boom");
    }

    @Transactional
    public void saveThenFailChecked() throws Exception { // checked exception: still commits
        notes.save(new Note("committed anyway"));
        throw new Exception("checked boom");
    }

    public long noteCount() { return notes.count(); }
}

@RestController
@RequestMapping("/api")
class ApiController {
    private final LibraryService lib;
    ApiController(LibraryService lib) { this.lib = lib; }

    @GetMapping("/authors") List<String> authors() { return lib.titlesPerAuthor(); }
    @GetMapping("/authors/fast") String fast() { return "ok"; }
    record BookRequest(String title, int pages, java.time.LocalDate published, java.util.List<String> tags) {}
    @PostMapping("/authors/{id}/books") BookRequest addBook(@PathVariable long id, @RequestParam(defaultValue = "false") boolean dryRun, @RequestBody BookRequest b) { return b; }

    @PostMapping("/notes/rollback") String rollback() {
        try { lib.saveThenFail(); } catch (IllegalStateException e) { throw new ResponseStatusException(HttpStatus.CONFLICT, "rolled back"); }
        return "unreachable";
    }

    @PostMapping("/notes/checked") String checked() throws Exception {
        try { lib.saveThenFailChecked(); } catch (Exception e) { throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "failed"); }
        return "unreachable";
    }

    @GetMapping("/notes/count") long count() { return lib.noteCount(); }
    @GetMapping("/slow") String slow() throws Exception { Thread.sleep(500); return "slow"; }
    @GetMapping("/admin/report") String admin() { return "admin only"; }
}
