package discount

func Amount(cents, percent int64) int64 {
	return (cents*percent + 50) / 100
}
