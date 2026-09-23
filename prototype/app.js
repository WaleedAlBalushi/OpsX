document.addEventListener("DOMContentLoaded", () => {

  /*
   * Generic search/filter
   */
  const searchInputs = document.querySelectorAll(".search-input");

  searchInputs.forEach((input) => {

    input.addEventListener("input", () => {

      const searchValue = input.value.toLowerCase().trim();

      const targetSelector = input.dataset.searchTarget;

      if (!targetSelector) return;

      const rows = document.querySelectorAll(targetSelector);

      rows.forEach((row) => {

        if (row.classList.contains("register-head")) {
          return;
        }

        const text = row.textContent.toLowerCase();

        if (text.includes(searchValue)) {
          row.style.display = "";
        } else {
          row.style.display = "none";
        }

      });

    });

  });


  /*
   * Existing overview search box
   */
  const overviewSearch = document.querySelector(
    ".customers-panel .table-controls input"
  );

  if (overviewSearch) {

    overviewSearch.addEventListener("input", () => {

      const value = overviewSearch.value
        .toLowerCase()
        .trim();

      const rows = document.querySelectorAll(
        ".customer-table .table-row:not(.table-head)"
      );

      rows.forEach((row) => {

        const matches =
          row.textContent
            .toLowerCase()
            .includes(value);

        row.style.display =
          matches ? "" : "none";

      });

    });

  }


  /*
   * Ticket search
   */
  const ticketSearch = document.querySelector(
    ".ticket-table + *"
  );

  const ticketInput = document.querySelector(
    ".ticket-table"
  )?.closest(".panel")
    ?.querySelector(".table-controls input");

  if (ticketInput) {

    ticketInput.addEventListener("input", () => {

      const value = ticketInput.value
        .toLowerCase()
        .trim();

      document
        .querySelectorAll(
          ".ticket-table-row:not(.ticket-table-head)"
        )
        .forEach((row) => {

          row.style.display =
            row.textContent
              .toLowerCase()
              .includes(value)
              ? ""
              : "none";

        });

    });

  }

});