# pg_dump must be the same major version as the database server, or newer. Supabase runs 17.
FROM postgres:17-alpine
RUN apk add --no-cache age bash
COPY backup.sh extras.sql restore.sh /app/
RUN chmod +x /app/restore.sh
RUN ln -s /app/restore.sh /usr/local/bin/restore
# The Worker starts the container idle and runs backup.sh in it; it ends by itself after 15 minutes whatever happens.
# Restoring by hand: docker run ... printio-restore restore verify ...
CMD ["sleep", "900"]
