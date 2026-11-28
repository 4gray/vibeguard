# Domain errors extend DomainError

That way the HTTP handler turns them into a 4xx with a code, not a 500.
