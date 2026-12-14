function intToWords(n) {
    const ones = [
        '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
        'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
        'Seventeen', 'Eighteen', 'Nineteen',
    ];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    if (n === 0) return 'Zero';
    if (n < 20) return ones[n];
    if (n < 100) return `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`;
    if (n < 1000) return `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${intToWords(n % 100)}` : ''}`;
    if (n < 100000) {
        return `${intToWords(Math.floor(n / 1000))} Thousand${n % 1000 ? ` ${intToWords(n % 1000)}` : ''}`;
    }
    if (n < 10000000) {
        return `${intToWords(Math.floor(n / 100000))} Lac${n % 100000 ? ` ${intToWords(n % 100000)}` : ''}`;
    }
    return `${intToWords(Math.floor(n / 10000000))} Crore${n % 10000000 ? ` ${intToWords(n % 10000000)}` : ''}`;
}

export function amountToWords(amount, currencyName = 'Taka', subUnit = 'Paisa') {
    const totalSubUnits = Math.round(Math.abs(Number(amount || 0)) * 100);
    const whole = Math.floor(totalSubUnits / 100);
    const frac = totalSubUnits % 100;
    const wholeWords = intToWords(whole);
    if (frac > 0) {
        return `${currencyName} ${wholeWords} & ${intToWords(frac)} ${subUnit} Only`;
    }
    return `${currencyName} ${wholeWords} Only`;
}
