package main

import (
	"fmt"
	"os"
	"strconv"

	"example.org/discount"
)

func main() {
	if len(os.Args) != 3 {
		os.Exit(2)
	}
	cents, err := strconv.ParseInt(os.Args[1], 10, 32)
	percent, invalid := strconv.ParseInt(os.Args[2], 10, 32)
	if err != nil || invalid != nil || cents < 0 || percent < 0 || percent > 100 {
		os.Exit(2)
	}
	fmt.Printf("due=%d\n", cents-discount.Amount(cents, percent))
}
