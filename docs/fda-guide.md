# Choose an FDA query

Use the [server setup guide](../README.md#connect-a-client) to connect an MCP client. In BioClaw, the FDA server is already part of both images. Start with a public product name or application number.

## Choose a tool

| Question | Tool or method | Check the result |
| --- | --- | --- |
| Which product matches this name? | `resolve_drug` | Compare the active ingredient, product name and matching records. |
| What does the label say? | `get_label_sections` or `compare_labels` | Check the product and version of each label. |
| What approvals are on record? | `get_approval_history` | Retain the application number and action date. |
| Which reports match the filters? | `summarise_adverse_events` | Describe the report counts and filters. Do not infer incidence or causation from a count. |
| Which patents or exclusivity periods are listed? | `fda_info` with `get_patent_exclusivity` | Match the application number to the intended product. |
| Which biologics are listed? | `fda_info` with `search_purple_book` | Distinguish the reference product from individual matches. |

## Request an approval record

Select `get_approval_history` and pass these arguments.

```json
{"drug_name": "aspirin", "limit": 1}
```

The limit restricts the response to one result. Check the product identity and application number before you request related records. For a direct Orange Book search, select `fda_info` and pass the method inside the arguments.

```json
{"method": "search_orange_book", "drug_name": "Lipitor"}
```

## Understand the source

The openFDA queries use remote data. Orange Book and Purple Book searches use a local SQLite database. The first request may need network access and a writable cache directory. See [how the cache is built](orange-purple-book-implementation.md) and [the database schema](orange-purple-book-schema.md).

## Query reference

The following notes describe openFDA query syntax. The [tool reference](../README.md#operation-reference) lists the MCP operations that accept requests.

- [Advanced syntax](fda_queries/fda-advanced-syntax.md)

- [Dates and ranges](fda_queries/fda-dates-and-ranges.md)

- [Missing values](fda_queries/fda-missing-values.md)

- [Pagination](fda_queries/fda-paging.md)

- [Query parameters](fda_queries/fda-query-parameters.md)

- [Query syntax](fda_queries/fda-query-syntax.md)

- [Time series](fda_queries/fda-timeseries.md)

- [Wildcard search](fda_queries/fda-wildcard-search.md)
