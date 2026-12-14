# Springy walkthrough

Springy shows what a Spring Boot app is doing: which requests came in, what SQL and transactions each one used, which security filter said no, and what the app's beans and endpoints are. This walkthrough uses the live demo, a recording of Springy's example app (`example/`). Follow the steps in order. Each one says what to click and what you should see.

The demo is read-only. It shows a recorded session as it was captured. The API Client, clearing and live recording are turned off in the demo.

## 1. Architecture: the shape of the system

The page opens on **Architecture** with **Everything recorded** selected.

- Three boxes, left to right: **Clients** (who called the app), **test-app** (the Spring Boot app), and **H2 · testdb** (its database).
- Each arrow shows how many calls went along it and their 95th-percentile time (p95). A **red** arrow means some calls failed. The app box shows its request count and how many errors it had.
- Click **test-app**. The panel on the right lists its endpoints, the calls it makes, and the beans behind it. Click an endpoint to see it in the Requests tab.

What to notice: the database arrow shows the query count and its p95 time. Open the Requests tab to see which requests ran those queries.

## 2. Requests: one request, explained

Click **Requests**. Each row is one request: time, method and path, status, number of SQL queries, and duration. Click a row to open it.

Open these four requests, in this order.

**a) `POST /api/notes/rollback` (409): a rolled-back transaction**
- Find the **Transactions** section. It says the transaction was rolled back.
- The explanation names the method that threw (`LibraryService.saveThenFail`) and the exception (`IllegalStateException`). That exception is a runtime exception, so Spring rolls back.

**b) `POST /api/notes/checked` (500): the checked-exception trap**
- The Transactions section says **committed despite an exception**.
- The method threw a checked `Exception`. Spring rolls back only on runtime exceptions and errors by default, so the data was saved even though the request failed. This is a common surprise, and Springy shows it.

**c) `GET /api/admin/report` (401): why access was refused**
- The explanation says Spring Security's `AuthorizationFilter` denied the request because the path `/api/admin/**` requires `ROLE_ADMIN`.
- The Spring Security section lists the filter chain. The caller was not logged in (anonymous). Names and credentials are never recorded.

**d) `GET /api/authors` (200, with an **N+1** badge): a repeated query**
- The explanation says the same query ran 15 times in one request. Each run loads one author's books, so the request makes many small queries where one join would do.
- Springy only suggests this when it sees the pattern. Check the SQL list to see the query it means.

## 3. Compare two requests

On any request that has another request to the same endpoint, open the **Compare with** menu at the top of the detail panel and pick one. Springy lines the two requests up step by step and points at what changed: a slower query, an extra filter, a different transaction outcome.

Try it on `GET /api/authors`: compare the slow request with the fastest one.

## 4. Spring: what is inside the app

Click **Spring**.

- The header shows the app name, Java and Spring versions, how many beans it has, and its endpoints.
- **Bean dependency graph**: each box is a bean. Arrows point from a bean to what it needs. Click a bean to follow its dependencies; everything else dims. Tick **Include framework beans the app uses directly** to show Spring's own beans that the app depends on.

## 5. What the demo does not do

- The **API Client** (sending your own requests) needs Springy running next to your app, so it is off here.
- The recording cannot be changed or cleared.
- The page is a snapshot. It was captured from the example app once and does not update.

## Run it on your own app

To see live data, run Springy on your machine next to your app. The [README](../README.md) has the steps. To try it with the example first, follow **Try it first** in the README.
