"""One module per data source. Each exposes an ingest entry point that writes
untouched raw files and a Parquet snapshot, and never transforms values."""
