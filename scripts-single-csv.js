(function() {
    const PAGE_COUNT = 25;

    const getCookie = (name) => {
        const cookies = document.cookie.split('; ');
        const cookieMap = cookies.map(it => it.split('='))
            .reduce((prev, curr) => {
                const [key, value] = curr;
                return {
                    ...prev,
                    [key]: value,
                }
            }, {})
        return cookieMap[name]
    }

    const fetchHeaders = () => {
        const headers = new Headers();
        headers.append('authority', 'api.koinly.io');
        headers.append('accept', 'application/json, text/plain, */*');
        headers.append('accept-language', 'en-GB,en-US;q=0.9,en;q=0.8');
        headers.append('access-control-allow-credentials', 'true');
        headers.append('caches-requests', '1');
        headers.append('cookie', document.cookie);
        headers.append('origin', 'https://app.koinly.io');
        headers.append('referer', 'https://app.koinly.io/');
        headers.append('sec-fetch-dest', 'empty');
        headers.append('sec-fetch-mode', 'cors');
        headers.append('sec-fetch-site', 'same-site');
        headers.append('sec-gpc', '1');
        headers.append('user-agent', navigator.userAgent);
        headers.append('x-auth-token', getCookie('API_KEY'));
        headers.append('x-portfolio-token', getCookie('PORTFOLIO_ID'));
        return headers;
    }

    const fetchSession = async () => {
        const requestOptions = {
            method: 'GET',
            headers: fetchHeaders(),
            redirect: 'follow'
        };

        try {
            const response = await fetch('https://api.koinly.io/api/sessions', requestOptions);
            return response.json();
        } catch(err) {
            console.error(err)
            throw new Error('Fetch session failed')
        }
    }

    const fetchPage = async (pageNumber) => {
        const requestOptions = {
            method: 'GET',
            headers: fetchHeaders(),
            redirect: 'follow'
        };

        try {
            const response = await fetch(`https://api.koinly.io/api/transactions?per_page=${PAGE_COUNT}&order=date&page=${pageNumber}`, requestOptions);
            return response.json();
        } catch(err) {
            console.error(err)
            throw new Error(`Fetch failed for page=${pageNumber}`)
        }
    }

    const getAllTransactions = async () => {
        const firstPage = await fetchPage(1);
        const totalPages = firstPage.meta.page.total_pages;
        const promises = [];
        for (let i=2; i <= totalPages; i++) {
            promises.push(fetchPage(i));
        }
        const remainingPages = await Promise.all(promises);
        const allPages = [firstPage, ...remainingPages];
        return allPages.flatMap(it => it.transactions);
    }

    // Helper: safely read a numeric field, returning '' if absent.
    // Confirmed schema returns these as plain numeric strings (e.g. "0.0",
    // "112.1493924571"), but this tolerates a nested { amount } shape too.
    const num = (v) => {
        if (v === null || v === undefined) return '';
        if (typeof v === 'object') return v.amount ?? '';
        return v;
    };

    // CSV-safe: wrap in quotes if the value contains a comma, quote, or newline.
    const csvCell = (v) => {
        const s = String(v ?? '');
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };

    const toCSVFile = (baseCurrency, transactions) => {

        // Headings
        // Representing Koinly Spreadsheet (https://docs.google.com/spreadsheets/d/1dESkilY70aLlo18P3wqXR_PX1svNyAbkYiAk2tBPJng/edit#gid=0)
        const headings = [
           'Date',
           'Sent Amount',
           'Sent Currency',
           'Received Amount',
           'Received Currency',
           'Fee Amount',
           'Fee Currency',
           'Net Worth Amount',
           'Net Worth Currency',
           'Label',
           'Description',
           'TxHash',
           // EXTRA_HEADERS: confirmed from live API schema (cost_basis_method = acb_canada)
           'Gain',                 // t.gain — realized gain/loss in base currency
           'Sent Cost Basis',      // t.from.cost_basis — basis of disposed asset
           'Received Cost Basis',  // t.to.cost_basis — basis assigned to acquired asset
           'Missing Cost Basis',   // t.missing_cost_basis — flag: basis could not be computed
           'Disposal Missing Acq', // t.disposal_missing_acq_value_at — flag: disposal lacks acquisition value
           'Cost Basis Method',    // t.cost_basis_method — e.g. acb_canada
           'Fee Value',            // t.fee_value — fee in base currency
           'Net Value Source',     // t.net_value_source — price source/timestamp (audit)
           'Wallet',               // t.from.wallet.name || t.to.wallet.name
           'Ignored',              // t.ignored — true means excluded from tax
           'Tx Id',                // t.id — stable identifier
        ]

        transactionRows = transactions.map((t) => {
           const row = [
               t.date,
               t.from ? t.from.amount : '',
               t.from ? t.from.currency.symbol : '',
               t.to ? t.to.amount : '',
               t.to ? t.to.currency.symbol : '',
               t.fee ? t.fee.amount : '',
               t.fee ? t.fee.currency.symbol : '',
               t.net_value,
               baseCurrency,
               t.type,
               t.description,
               t.txhash,
               // EXTRA_FIELDS: order matches EXTRA_HEADERS above. Paths confirmed from API schema.
               num(t.gain),
               t.from ? num(t.from.cost_basis) : '',
               t.to ? num(t.to.cost_basis) : '',
               t.missing_cost_basis ?? '',
               t.disposal_missing_acq_value_at ?? '',
               t.cost_basis_method ?? '',
               num(t.fee_value),
               t.net_value_source ?? '',
               (t.from && t.from.wallet ? t.from.wallet.name : (t.to && t.to.wallet ? t.to.wallet.name : '')),
               t.ignored ?? '',
               t.id ?? '',
           ]
           return row.map(csvCell).join(',');
        });

        const csv = [
            headings.join(','),
            ...transactionRows
        ].join('\n');

        const hiddenElement = document.createElement('a');
        hiddenElement.href = 'data:text/csv;charset=utf-8,' + encodeURI(csv);
        hiddenElement.target = '_blank';
        hiddenElement.download = 'Koinly Transactions.csv';
        hiddenElement.click();
    }

    const run = async () => {
        const session = await fetchSession()
        const baseCurrency = session.portfolios[0].base_currency.symbol;
        const transactions = await getAllTransactions()
        console.log('Your Koinly Transactions\n', transactions)

        // FIELD DISCOVERY HELPER:
        // Logs every field name on a sample sell transaction so you can confirm
        // the exact gain/cost-basis property names for your account.
        const sample = transactions.find(t => t.type === 'sell') || transactions[0];
        console.log('Sample transaction field names:', Object.keys(sample));
        console.log('Full sample transaction (copy this):', JSON.stringify(sample, null, 2));

        toCSVFile(baseCurrency, transactions)
    }

    run()
})()
